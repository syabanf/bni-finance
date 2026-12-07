package member

import (
	"net/http"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/members", h.list)
	mux.HandleFunc("POST /api/v1/members", auth.RequireAdmin(h.create))
	// Literal patterns beat wildcards in Go 1.22 routing, so this stays
	// reachable alongside /members/{id}.
	mux.HandleFunc("GET /api/v1/members/renewal-due", h.renewalDue)
	// Pengajuan perpanjangan member: pekerjaan admin, sama seperti mengubah member.
	mux.HandleFunc("POST /api/v1/members/extension-submissions", auth.RequireAdmin(h.ajukan))
	mux.HandleFunc("DELETE /api/v1/members/{id}/extension-submission", auth.RequireAdmin(h.batalkanPengajuan))
	mux.HandleFunc("GET /api/v1/members/{id}", h.get)
	mux.HandleFunc("PATCH /api/v1/members/{id}", auth.RequireAdmin(h.update))
	mux.HandleFunc("DELETE /api/v1/members/{id}", auth.RequireAdmin(h.remove))
	mux.HandleFunc("POST /api/v1/members/{id}/restore", auth.RequireAdmin(h.pulihkan))
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	f := domain.MemberFilter{
		ChapterID:   httpx.Query(r, "chapterId"),
		City:        httpx.Query(r, "city"),
		Pengajuan:   httpx.Query(r, "extension"),
		Status:      httpx.Query(r, "status"),
		Search:      httpx.Query(r, "q"),
		RenewalFrom: httpx.Query(r, "renewalFrom"),
		RenewalTo:   httpx.Query(r, "renewalTo"),
		IDs:         httpx.QueryList(r, "ids", 200),
		Kelompok:    httpx.Query(r, "kelompok"),
		Kontak:      httpx.Query(r, "kontak"),
		// Hanya "true" yang menyalakan, sama seperti ?summary.
		PunyaJatuhTempo: httpx.Query(r, "punyaJatuhTempo") == "true",
		Arsip:           httpx.Query(r, "archived") == "true",
		Limit:           httpx.QueryInt(r, "limit", 50, 1, 200),
		Offset:          httpx.QueryInt(r, "offset", 0, 0, 1_000_000),
	}

	items, total, err := h.svc.List(r.Context(), f)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	if items == nil {
		items = []domain.Member{}
	}
	meta := listMeta{Total: total, Limit: f.Limit, Offset: f.Offset}

	// Satu query agregat tambahan, jadi hanya dihitung bila diminta.
	if httpx.Query(r, "summary") == "true" {
		perStatus, err := h.svc.Summary(r.Context(), f)
		if err != nil {
			httpx.Fail(w, err)
			return
		}
		meta.Summary = &memberSummary{ByStatus: perStatus}
	}
	httpx.JSON(w, http.StatusOK, listResponse{Data: items, Meta: meta})
}

type memberSummary struct {
	// ByStatus menghitung seluruh hasil filter TANPA saringan statusnya.
	ByStatus map[string]int `json:"byStatus"`
}

type listMeta struct {
	Total   int            `json:"total"`
	Limit   int            `json:"limit"`
	Offset  int            `json:"offset"`
	Summary *memberSummary `json:"summary,omitempty"`
}

type listResponse struct {
	Data []domain.Member `json:"data"`
	Meta listMeta        `json:"meta"`
}

func (h *Handler) renewalDue(w http.ResponseWriter, r *http.Request) {
	days := httpx.QueryInt(r, "days", 30, 1, 365)
	limit := httpx.QueryInt(r, "limit", 100, 1, 500)

	items, err := h.svc.RenewalDue(r.Context(), days, limit)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, httpx.List(items, len(items), limit, 0))
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	m, err := h.svc.Get(r.Context(), r.PathValue("id"))
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, m)
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var in domain.CreateMemberInput
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	m, err := h.svc.Create(r.Context(), in)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, m)
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	var in domain.UpdateMemberInput
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	m, err := h.svc.Update(r.Context(), r.PathValue("id"), in)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, m)
}

func (h *Handler) remove(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Delete(r.Context(), r.PathValue("id")); err != nil {
		httpx.Fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) pulihkan(w http.ResponseWriter, r *http.Request) {
	m, err := h.svc.Pulihkan(r.Context(), r.PathValue("id"))
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, m)
}

func (h *Handler) ajukan(w http.ResponseWriter, r *http.Request) {
	var in struct {
		MemberIDs   []string `json:"memberIds"`
		SubmittedAt string   `json:"submittedAt"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	user, _ := auth.UserFrom(r.Context())
	out, err := h.svc.AjukanPerpanjangan(r.Context(), in.MemberIDs, in.SubmittedAt, user.Name)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (h *Handler) batalkanPengajuan(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.BatalkanPerpanjangan(r.Context(), r.PathValue("id")); err != nil {
		httpx.Fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
