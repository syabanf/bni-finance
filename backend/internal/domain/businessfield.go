package domain

import (
	"fmt"
	"strings"
	"time"
)

// BusinessField adalah satu bidang usaha di master data. Member menyimpan
// namanya sebagai teks, jadi MemberCount dihitung dari kecocokan nama.
type BusinessField struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	MemberCount int       `json:"memberCount"`
	CreatedAt   time.Time `json:"createdAt"`
}

// MaxBusinessFieldName membatasi panjang nama supaya pilihan di formulir tetap terbaca.
const MaxBusinessFieldName = 80

type SaveBusinessFieldInput struct {
	Name string `json:"name"`
}

// Bersih mengembalikan nama tanpa spasi berlebih, atau galat bila tidak sah.
func (in SaveBusinessFieldInput) Bersih() (string, error) {
	nama := strings.Join(strings.Fields(in.Name), " ")
	switch {
	case nama == "":
		return "", fmt.Errorf("nama bidang usaha wajib diisi")
	case len([]rune(nama)) > MaxBusinessFieldName:
		return "", fmt.Errorf("nama bidang usaha paling panjang %d karakter", MaxBusinessFieldName)
	}
	return nama, nil
}
