package logic

import (
	"testing"
	"time"

	"audio-app-backend/core/domain"
)

func makeTestAudio(id uint, title, author, catName string, catID uint, tags []string, views int64) domain.Audio {
	return domain.Audio{
		ID:           id,
		Title:        title,
		Author:       author,
		CategoryID:   catID,
		CategoryName: catName,
		TagNames:     tags,
		ViewCount:    views,
		CreatedAt:    time.Date(2026, 1, int(id%28)+1, 0, 0, 0, 0, time.UTC),
	}
}

func TestRelatedAudios_FivePartSeriesCircularOrder(t *testing.T) {
	parts := []domain.Audio{
		makeTestAudio(101, "[Full] Trọng Sinh Đô Thị Tu Tiên - Phần 1", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 900),
		makeTestAudio(102, "Trọng Sinh Đô Thị Tu Tiên - Phần 2", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 800),
		makeTestAudio(103, "Trọng Sinh Đô Thị Tu Tiên - Phần 3", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 700),
		makeTestAudio(104, "Trọng Sinh Đô Thị Tu Tiên - Phần 4", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 600),
		makeTestAudio(105, "Trọng Sinh Đô Thị Tu Tiên - Phần 5 (End)", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 500),
		makeTestAudio(201, "Truyện Đô Thị Khác Siêu Hot", "Thỏ Con Audio", "Đô Thị", 1, []string{"Full", "Trọng Sinh"}, 99999),
	}

	// From Part 3 -> [4, 5, 1, 2]
	res3 := RankRelatedAudios(parts[2], parts, 60)
	if res3.SeriesCount != 4 {
		t.Fatalf("expected 4 series matches from Part 3, got %d", res3.SeriesCount)
	}
	gotIDs3 := []uint{res3.Matches[0].Audio.ID, res3.Matches[1].Audio.ID, res3.Matches[2].Audio.ID, res3.Matches[3].Audio.ID}
	wantIDs3 := []uint{104, 105, 101, 102}
	for i := range wantIDs3 {
		if gotIDs3[i] != wantIDs3[i] {
			t.Fatalf("from Part 3: index %d expected ID %d, got %d (full=%v)", i, wantIDs3[i], gotIDs3[i], gotIDs3)
		}
		if !res3.Matches[i].IsSameSeries || res3.Matches[i].Tier != 1 || res3.Matches[i].PrimaryLabel != "Cùng bộ" {
			t.Fatalf("expected Tier 1 Cùng bộ for match %d, got %+v", i, res3.Matches[i])
		}
	}
	if res3.Matches[0].PartRelation != "next" || res3.Matches[1].PartRelation != "later" || res3.Matches[2].PartRelation != "earlier" || res3.Matches[3].PartRelation != "prev" {
		t.Fatalf("unexpected partRelations from Part 3: %s, %s, %s, %s",
			res3.Matches[0].PartRelation, res3.Matches[1].PartRelation, res3.Matches[2].PartRelation, res3.Matches[3].PartRelation)
	}

	// From Part 5 -> all smaller parts [1, 2, 3, 4], with Part 4 marked prev
	res5 := RankRelatedAudios(parts[4], parts, 60)
	if res5.SeriesCount != 4 {
		t.Fatalf("expected 4 series matches from Part 5, got %d", res5.SeriesCount)
	}
	wantIDs5 := []uint{101, 102, 103, 104}
	for i := range wantIDs5 {
		if res5.Matches[i].Audio.ID != wantIDs5[i] {
			t.Fatalf("from Part 5: index %d expected ID %d, got %d", i, wantIDs5[i], res5.Matches[i].Audio.ID)
		}
	}
	if res5.Matches[3].PartRelation != "prev" {
		t.Fatalf("expected Part 4 to be 'prev' when viewing Part 5, got %q", res5.Matches[3].PartRelation)
	}

	// From Part 1 -> [2, 3, 4, 5], Part 2 marked next
	res1 := RankRelatedAudios(parts[0], parts, 60)
	wantIDs1 := []uint{102, 103, 104, 105}
	for i := range wantIDs1 {
		if res1.Matches[i].Audio.ID != wantIDs1[i] {
			t.Fatalf("from Part 1: index %d expected ID %d, got %d", i, wantIDs1[i], res1.Matches[i].Audio.ID)
		}
	}
	if res1.Matches[0].PartRelation != "next" {
		t.Fatalf("expected Part 2 to be 'next' when viewing Part 1, got %q", res1.Matches[0].PartRelation)
	}
}

func TestRelatedAudios_TitleVariationsAndToneVariants(t *testing.T) {
	catalog := []domain.Audio{
		makeTestAudio(1, "【Full】Đại Phụng Đả Canh Nhân - Phần 1: Khởi Đầu | KinN Truyện Audio", "KinN Truyện Audio", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(2, "Full Bộ | Đại Phụng Đả Canh Nhân P.2", "KinN Truyện Audio", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(3, "Full---Đại Phụng Đả Canh Nhân (Phần 3/5) - Trường An Bí Ẩn", "KinN Truyện Audio", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(4, "Đại Phụng Đả Canh Nhân Part 4 of 5", "KinN Truyện Audio", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(5, "ĐẠI PHỤNG ĐẢ CANH NHÂN - Phần 5 (Hết)", "KinN Truyện Audio", "Tiên Hiệp", 2, nil, 100),
	}

	res := RankRelatedAudios(catalog[2], catalog, 60)
	if res.SeriesCount != 4 {
		t.Fatalf("expected all 4 sibling parts with varied decorations to match Cùng bộ, got %d", res.SeriesCount)
	}
	wantOrder := []uint{4, 5, 1, 2}
	for i, id := range wantOrder {
		if res.Matches[i].Audio.ID != id {
			t.Fatalf("index %d: expected %d, got %d (part=%v)", i, id, res.Matches[i].Audio.ID, res.Matches[i].PartNumber)
		}
	}

	// Tone placement variant: Hòa vs Hoà
	toneA := makeTestAudio(10, "Thái Cổ Hòa Thần - Phần 1", "Kênh A", "Huyền Huyễn", 3, nil, 10)
	toneB := makeTestAudio(11, "Thái Cổ Hoà Thần - Phần 2", "Kênh A", "Huyền Huyễn", 3, nil, 10)
	toneRes := RankRelatedAudios(toneA, []domain.Audio{toneA, toneB}, 60)
	if toneRes.SeriesCount != 1 || toneRes.Matches[0].Audio.ID != 11 {
		t.Fatalf("expected tone variant Hòa/Hoà to match same series, got %+v", toneRes)
	}
}

func TestRelatedAudios_ImplicitPart1AndChapterRangesAndFullCountGuard(t *testing.T) {
	// Implicit Part 1 (no number) + Parts 2..4
	implicitCatalog := []domain.Audio{
		makeTestAudio(1, "Vạn Cổ Thần Đế", "Audio A", "Huyền Huyễn", 1, nil, 500),
		makeTestAudio(2, "Vạn Cổ Thần Đế - Phần 2", "Audio A", "Huyền Huyễn", 1, nil, 400),
		makeTestAudio(3, "Vạn Cổ Thần Đế - Phần 3", "Audio A", "Huyền Huyễn", 1, nil, 300),
		makeTestAudio(4, "Vạn Cổ Thần Đế - Phần 4", "Audio A", "Huyền Huyễn", 1, nil, 200),
	}
	resImp := RankRelatedAudios(implicitCatalog[1], implicitCatalog, 60)
	if resImp.SeriesCount != 3 {
		t.Fatalf("expected 3 series matches, got %d", resImp.SeriesCount)
	}
	// From Part 2 -> [3, 4, 1] with implicit Part 1 at the end marked 'prev' and partNumber=1
	if resImp.Matches[0].Audio.ID != 3 || resImp.Matches[1].Audio.ID != 4 || resImp.Matches[2].Audio.ID != 1 {
		t.Fatalf("unexpected order with implicit part 1: [%d, %d, %d]",
			resImp.Matches[0].Audio.ID, resImp.Matches[1].Audio.ID, resImp.Matches[2].Audio.ID)
	}
	if resImp.Matches[2].PartRelation != "prev" || resImp.Matches[2].PartNumber == nil || *resImp.Matches[2].PartNumber != 1 {
		t.Fatalf("expected implicit Part 1 to have PartNumber=1 and PartRelation='prev', got %+v", resImp.Matches[2])
	}

	// Chapter range series
	rangeCatalog := []domain.Audio{
		makeTestAudio(11, "Phàm Nhân Tu Tiên - Chương 1-100", "Audio B", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(12, "Phàm Nhân Tu Tiên - Chương 101-200", "Audio B", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(13, "Phàm Nhân Tu Tiên - Chương 201-300", "Audio B", "Tiên Hiệp", 2, nil, 100),
		makeTestAudio(14, "Phàm Nhân Tu Tiên - Chương 301-400", "Audio B", "Tiên Hiệp", 2, nil, 100),
	}
	resRange := RankRelatedAudios(rangeCatalog[1], rangeCatalog, 60)
	if resRange.SeriesCount != 3 {
		t.Fatalf("expected 3 range-series matches, got %d", resRange.SeriesCount)
	}
	if resRange.Matches[0].Audio.ID != 13 || resRange.Matches[1].Audio.ID != 14 || resRange.Matches[2].Audio.ID != 11 {
		t.Fatalf("unexpected chapter range order: [%d, %d, %d]",
			resRange.Matches[0].Audio.ID, resRange.Matches[1].Audio.ID, resRange.Matches[2].Audio.ID)
	}

	// Full 700 Tập must NOT be parsed as Part 700
	parsedFull := ParseAudioTitle("Full 700 Tập | HÓA THÀNH THẦN THỤ", "Kênh C")
	if parsedFull.PartNumber != nil {
		t.Fatalf("expected PartNumber=nil for 'Full 700 Tập', got %d", *parsedFull.PartNumber)
	}
}

func TestRelatedAudios_GenericGenreAndTagNoiseSuppressionAndCrossAuthorPriority(t *testing.T) {
	cur := makeTestAudio(1, "Xuyên Không Cao Võ Mỗi Giây Tăng Một Năm Tu Vi, Ta Vô Địch Chư Thiên", "Thỏ Con Audio", "Xuyên Không", 10, []string{"Full", "Cao Võ"}, 100)
	other1 := makeTestAudio(2, "Full - Xuyên Không Cao Võ - Ta Có Thể Rút Thiên Phú Từ Tương Lai", "KinN Truyện Audio", "Huyền Huyễn", 99, []string{"Full", "Truyện Audio"}, 500)
	other2 := makeTestAudio(3, "Full Bộ | Xuyên Không Kích Hoạt Hệ Thống Lãnh Chúa", "KinN Truyện Audio", "Xuyên Không", 10, []string{"Full"}, 500)

	res := RankRelatedAudios(cur, []domain.Audio{cur, other1, other2}, 60)
	// other1 shares only generic words "Xuyên Không Cao Võ" and generic tag "Full", different category -> must NOT match
	for _, m := range res.Matches {
		if m.Audio.ID == 2 {
			t.Fatalf("did not expect unrelated generic-genre/generic-tag audio 2 to match, got %+v", m)
		}
		if m.Audio.ID == 3 && (m.IsSameSeries || m.PrimaryLabel == "Cùng tên" || m.PrimaryLabel == "Cùng thẻ") {
			t.Fatalf("audio 3 should only match by category ('Cùng thể loại'), not series/title/generic tag: %+v", m)
		}
	}

	// Cross-author same-series must still match, but same-author series ranks above cross-author
	sCur := makeTestAudio(50, "Thần Hào Hệ Thống Toàn Năng Nhất - Phần 2", "Kênh A", "Đô Thị", 5, nil, 100)
	sSame := makeTestAudio(51, "Thần Hào Hệ Thống Toàn Năng Nhất - Phần 1", "Kênh A", "Đô Thị", 5, nil, 50)
	sCross := makeTestAudio(52, "Thần Hào Hệ Thống Toàn Năng Nhất - Phần 3", "Kênh B", "Đô Thị", 5, nil, 9999)

	sRes := RankRelatedAudios(sCur, []domain.Audio{sCur, sCross, sSame}, 60)
	if sRes.SeriesCount != 2 {
		t.Fatalf("expected 2 series matches (same + cross author), got %d", sRes.SeriesCount)
	}
	if sRes.Matches[0].Audio.ID != 51 || sRes.Matches[1].Audio.ID != 52 {
		t.Fatalf("expected same-author series (51) before cross-author series (52), got [%d, %d]",
			sRes.Matches[0].Audio.ID, sRes.Matches[1].Audio.ID)
	}
}
