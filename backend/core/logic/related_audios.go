package logic

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"audio-app-backend/core/domain"
)

// RelatedAudioMatch represents a ranked related audio item with match metadata.
type RelatedAudioMatch struct {
	Audio        domain.Audio `json:"audio"`
	Score        int          `json:"score"`
	Tier         int          `json:"tier"`
	Reasons      []string     `json:"reasons"`
	PrimaryLabel string       `json:"primaryLabel"`
	IsSameSeries bool         `json:"isSameSeries"`
	PartNumber   *int         `json:"partNumber,omitempty"`
	PartRelation string       `json:"partRelation,omitempty"`
}

// RelatedAudiosResult holds the ranked recommendations and series metadata for the current audio.
type RelatedAudiosResult struct {
	Matches           []RelatedAudioMatch
	SeriesCount       int
	CurrentPartNumber *int
}

// ParsedAudioTitle holds normalized title components and extracted series part info.
type ParsedAudioTitle struct {
	BaseTitle            string
	FoldedBaseTitle      string
	FoldedCoreTitle      string
	SubtitleStrippedBase string
	PartNumber           *int
	RangeStart           *int
	IsFinalPart          bool
	NonBoilerplateTokens []string
	DistinctiveTokens    []string
	WordSlice            []string
}

var (
	// Total counts like "Full 700 Tập", "Trọn bộ 500 chương", "Full 10 phần" must not be mistaken for a part number.
	totalCountPhraseRe = regexp.MustCompile(`(?i)(?:full|tron\s*bo|ban\s*full)\s*\.?\s*\d{1,5}\s*(?:tap|chuong|phan|quyen|hoi|ep|episode|part|vol|volume)\b`)

	// Explicit part markers: Phần 2, Phần 3/5, Part 2 of 5, Quyển 2, Season 2, Vol 2.
	explicitPartWordRe = regexp.MustCompile(`(?i)(?:^|[\s\-|–—:/•(\[,])(?:phan|part|quyen|season|vol(?:ume)?)\s*\.?\s*0*(\d{1,3})(?:\s*(?:/|of)\s*\d{1,3})?(?:$|[\s\-|–—:/•)\],.!?;])`)
	// Short prefix markers: P1, P.2, Q2, S2 bounded by start/separator/bracket.
	explicitShortPartRe = regexp.MustCompile(`(?i)(?:^|[\s\-|–—:/•(\[,])(?:p|q|s)\s*\.?\s*0*(\d{1,3})(?:\s*(?:/|of)\s*\d{1,3})?(?:$|[\s\-|–—:/•)\],.!?;])`)
	// Range markers: Tập 1-50, Chương 101 - 200, c.1-50, [1-50].
	chapterRangeRe       = regexp.MustCompile(`(?i)(?:^|[\s\-|–—:/•(\[,])(?:tap|chuong|hoi|c|ch)\s*\.?\s*0*(\d{1,5})\s*(?:-|–|~|→|den|to)\s*0*(\d{1,5})(?:$|[\s\-|–—:/•)\],.!?;])`)
	bracketedRangeRe     = regexp.MustCompile(`[\[(]\s*0*(\d{1,5})\s*(?:-|–|~|→)\s*0*(\d{1,5})\s*[\])]`)
	singleTapPartRe      = regexp.MustCompile(`(?i)(?:^|[\s\-|–—:/•(\[,])tap\s*\.?\s*0*(\d{1,3})(?:$|[\s\-|–—:/•)\],.!?;])`)
	finalPartRe          = regexp.MustCompile(`(?i)(?:phan\s*cuoi|tap\s*cuoi|chuong\s*cuoi|[\[(]\s*(?:end|het|cuoi)\s*[\])]|[\-|–—:/•]\s*(?:end|het)\s*$)`)
	prePartSubtitleSplit = regexp.MustCompile(`(?i)^(.+?)\s*(?:[\-|–—:/•]+\s*|\(\s*|\[\s*)(?:phan|part|quyen|season|vol(?:ume)?|p|q)\s*\.?\s*\d{1,3}(?:\s*(?:/|of)\s*\d{1,3})?(?:\s*[\])])?\s*[:\-–—|•/]+\s*.+$`)

	// Iterative title stripping regexes (run on accent-folded or NFC strings via helper).
	leadingBadgeRe = regexp.MustCompile(`(?i)^\s*(?:\[(?:full|tron\s*bo|ban\s*full|audio(?:\s*truyen)?|(?:tap|chuong|phan|quyen|hoi|ep(?:isode)?|part|vol(?:ume)?|season|p\.?|q\.?)\s*[\d\s\-–~→dento/,of.]*)\]|\((?:full|tron\s*bo|ban\s*full|audio(?:\s*truyen)?|(?:tap|chuong|phan|quyen|hoi|ep(?:isode)?|part|vol(?:ume)?|season|p\.?|q\.?)\s*[\d\s\-–~→dento/,of.]*)\)|(?:full(?:\s*(?:truyen|bo|audio))?(?:\s*\d+\s*(?:tap|chuong|phan|quyen|hoi))?|tron\s*bo(?:\s*\d+\s*(?:tap|chuong|phan))?|ban\s*full|truyen\s*audio(?:\s*hay)?|audio\s*truyen(?:\s*hay)?|review\s*truyen|tom\s*tat\s*truyen|nghe\s*truyen)\s*[\-:|•–—]*\s*|(?:(?:tap|chuong|phan|quyen|hoi|part|ep(?:isode)?|vol(?:ume)?|season|p|q)\s*\.?\s*\d+(?:\s*(?:-|–|~|→|den|to|/|,|\.|of)\s*\d+)*(?:\s*(?:cuoi|end|het|full))?\s*[\-:|•–—]*)|#\d+\s*[\-:|•–—]*)\s*[\-:|•–—]*\s*`)
	trailingBracketedRe = regexp.MustCompile(`(?i)\s*[\[(]\s*(?:(?:tap|phan|chuong|quyen|hoi|part|ep(?:isode)?|vol(?:ume)?|season|p\.?|q\.?|#)\s*\.?\s*[\d\s\-–~→dento/,of.]*(?:cuoi|end|het|moi)?|\d+\s*(?:/|of|-|–|~|→)\s*\d+|full|tron\s*bo|ban\s*full|hoan\s*thanh|ket\s*thuc|end|het|thuyet\s*minh|vietsub)\s*[\])]\s*$`)
	trailingSepRe       = regexp.MustCompile(`(?i)\s*[\-|–—:/•]+\s*(?:(?:tap|phan|chuong|quyen|hoi|part|ep(?:isode)?|vol(?:ume)?|season|p|q)\s*\.?\s*(?:\d+(?:\s*(?:-|–|~|→|den|to|/|,|\.|of)\s*\d+)*|cuoi|end|het|moi)|full(?:\s*\d+\s*(?:tap|chuong|phan))?(?:\s*(?:bo|truyen|audio))?|tron\s*bo(?:\s*\d+\s*tap)?|ban\s*full|hoan\s*thanh|ket\s*thuc|thuyet\s*minh|vietsub|truyen\s*audio(?:\s*hay)?|audio\s*truyen(?:\s*hay|full)?|review\s*truyen|#\d+|\d+\s*/\s*\d+)\s*$`)
	trailingBareRe      = regexp.MustCompile(`(?i)\s+(?:(?:tap|phan|chuong|quyen|hoi|part|ep(?:isode)?|vol(?:ume)?|season)\s*\.?\s*(?:\d+(?:\s*(?:-|–|~|→|den|to|/|,|\.|of)\s*\d+)*|cuoi|end|het)|(?:p|q)\.?\s*\d+(?:\s*/\s*\d+)?|#\d+|\d+\s*/\s*\d+|full|end|het)\s*$`)
	inlinePartSegRe     = regexp.MustCompile(`(?i)\s*[\-|–—:/•]+\s*(?:tap|phan|chuong|quyen|hoi|part|ep(?:isode)?|vol(?:ume)?|season|p|q)\s*\.?\s*\d+(?:\s*(?:-|–|~|→|den|to|/|,|\.|of)\s*\d+)*\s*[\-|–—:/•]+`)

	leadingGenrePrefixRe = regexp.MustCompile(`(?i)^(?:(?:xuyen\s*khong|he\s*thong|tien\s*hiep|huyen\s*huyen|do\s*thi|trong\s*sinh|cao\s*vo|tu\s*tien|kiem\s*hiep|ngon\s*tinh|mat\s*the|linh\s*di|khoa\s*huyen|vong\s*du|co\s*dai|dong\s*nhan|tu\s*chan|vo\s*hiep|hai\s*huoc|lich\s*su|quan\s*su)\s*){1,3}(?:[:|\-–—•/]+\s*|\s+)`)
	multiSpaceRe         = regexp.MustCompile(`\s+`)

	genericAuthors = map[string]bool{
		"chua ro":         true,
		"official":        true,
		"youtube creator": true,
		"unknown":         true,
		"admin":           true,
	}

	genericTagsFolded = map[string]bool{
		"full": true, "truyen full": true, "tron bo": true, "ban full": true,
		"hoan thanh": true, "hoan": true, "end": true, "ket thuc": true, "het": true,
		"audio": true, "truyen audio": true, "audio truyen": true, "truyen": true,
		"nghe truyen": true, "doc truyen": true, "truyen hay": true, "hay": true,
		"moi": true, "moi nhat": true, "hot": true, "top": true,
		"review": true, "tom tat": true, "thuyet minh": true, "vietsub": true,
		"youtube": true, "podcast": true, "radio": true, "dai tap": true,
		"nhieu tap": true, "tap full": true, "chung": true,
	}

	boilerplateWordsFolded = map[string]bool{
		"full": true, "tron": true, "bo": true, "truyen": true, "audio": true,
		"tap": true, "phan": true, "chuong": true, "quyen": true, "hoi": true,
		"part": true, "ep": true, "episode": true, "vol": true, "volume": true, "season": true,
		"review": true, "tom": true, "tat": true, "nghe": true, "doc": true,
		"hay": true, "nhat": true, "cuoi": true, "end": true, "het": true,
		"hoan": true, "thanh": true, "ket": true, "thuc": true, "ban": true,
		"thuyet": true, "minh": true, "vietsub": true, "official": true,
		"channel": true, "kenh": true, "p": true, "q": true, "c": true, "ch": true, "s": true,
		"va": true, "den": true, "cua": true, "la": true, "trong": true,
		"voi": true, "cho": true, "mot": true, "nhung": true, "cac": true, "khi": true,
		"duoc": true, "khong": true, "nay": true, "kia": true,
		"of": true, "to": true, "the": true, "and": true, "in": true,
	}

	genericGenreTokensFolded = map[string]bool{
		"xuyen": true, "he": true, "thong": true, "tien": true, "hiep": true,
		"tu": true, "chan": true, "huyen": true, "do": true, "thi": true,
		"trong": true, "sinh": true, "cao": true, "vo": true,
		"mat": true, "the": true, "kiem": true, "ngon": true,
		"tinh": true, "linh": true, "di": true, "kinh": true, "khoa": true,
		"vong": true, "du": true, "hai": true, "huoc": true, "co": true,
		"dai": true, "lich": true, "su": true, "quan": true, "dong": true,
		"nhan": true, "luyen": true, "thuc": true, "chuyen": true, "chuc": true,
		"phe": true, "vat": true, "sieu": true, "cap": true, "nguoi": true,
	}
)

func foldText(input string) string {
	noAccents := RemoveVietnameseAccents(strings.TrimSpace(input))
	var sb strings.Builder
	for _, r := range noAccents {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsSpace(r) {
			sb.WriteRune(r)
		} else {
			sb.WriteRune(' ')
		}
	}
	return strings.TrimSpace(multiSpaceRe.ReplaceAllString(sb.String(), " "))
}

func normalizeUnicodeBrackets(s string) string {
	replacer := strings.NewReplacer(
		"【", "[",
		"】", "]",
		"『", "[",
		"』", "]",
		"「", "[",
		"」", "]",
		"（", "(",
		"）", ")",
		"［", "[",
		"］", "]",
	)
	return replacer.Replace(s)
}

func normalizeFoldKeepPunct(s string) string {
	s = normalizeUnicodeBrackets(strings.TrimSpace(s))
	return RemoveVietnameseAccents(s)
}

func extractSeriesPartInfoFolded(foldedPunct string) (partNum *int, rangeStart *int, isFinal bool) {
	cleaned := totalCountPhraseRe.ReplaceAllString(foldedPunct, " ")

	if m := explicitPartWordRe.FindStringSubmatch(cleaned); len(m) >= 2 {
		if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
			partNum = &v
		}
	} else if m := explicitShortPartRe.FindStringSubmatch(cleaned); len(m) >= 2 {
		if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
			partNum = &v
		}
	}

	if m := chapterRangeRe.FindStringSubmatch(cleaned); len(m) >= 3 {
		if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
			rangeStart = &v
		}
	} else if m := bracketedRangeRe.FindStringSubmatch(cleaned); len(m) >= 3 {
		if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
			rangeStart = &v
		}
	}

	if partNum == nil && rangeStart == nil {
		if m := singleTapPartRe.FindStringSubmatch(cleaned); len(m) >= 2 {
			if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
				partNum = &v
			}
		}
	}

	if partNum == nil && rangeStart == nil && finalPartRe.MatchString(cleaned) {
		isFinal = true
	}

	return partNum, rangeStart, isFinal
}

func stripTitleDecorations(foldedPunct string, authorFolded string) string {
	clean := strings.TrimSpace(multiSpaceRe.ReplaceAllString(foldedPunct, " "))
	if clean == "" {
		return ""
	}

	if authorFolded != "" && len(authorFolded) >= 4 {
		for _, sep := range []string{"|", "-", "–", "—", "/", "•"} {
			idx := strings.LastIndex(clean, sep)
			if idx > 0 {
				tail := foldText(clean[idx+len(sep):])
				if tail == authorFolded {
					clean = strings.TrimSpace(clean[:idx])
					break
				}
			}
		}
	}

	for i := 0; i < 6; i++ {
		prev := clean
		clean = strings.TrimSpace(leadingBadgeRe.ReplaceAllString(clean, ""))
		clean = strings.TrimSpace(trailingBracketedRe.ReplaceAllString(clean, ""))
		clean = strings.TrimSpace(trailingSepRe.ReplaceAllString(clean, ""))
		clean = strings.TrimSpace(trailingBareRe.ReplaceAllString(clean, ""))
		clean = strings.TrimSpace(inlinePartSegRe.ReplaceAllString(clean, " - "))
		clean = strings.Trim(clean, " -|–—:/•,")
		clean = strings.TrimSpace(clean)
		if clean == prev {
			break
		}
	}

	return clean
}

func extractTokensFromFolded(folded string) (nonBoilerplate []string, distinctive []string, words []string) {
	if folded == "" {
		return nil, nil, nil
	}
	rawWords := strings.Fields(folded)
	words = make([]string, 0, len(rawWords))
	seenNon := make(map[string]bool, len(rawWords))
	seenDist := make(map[string]bool, len(rawWords))

	for _, w := range rawWords {
		if w == "" {
			continue
		}
		words = append(words, w)
		isDigits := true
		for _, r := range w {
			if !unicode.IsDigit(r) {
				isDigits = false
				break
			}
		}
		if isDigits || boilerplateWordsFolded[w] {
			continue
		}
		if !seenNon[w] {
			seenNon[w] = true
			nonBoilerplate = append(nonBoilerplate, w)
		}
		if len([]rune(w)) >= 2 && !genericGenreTokensFolded[w] && !seenDist[w] {
			seenDist[w] = true
			distinctive = append(distinctive, w)
		}
	}
	return nonBoilerplate, distinctive, words
}

// ParseAudioTitle normalizes a title, extracts part numbers/ranges, and builds series comparison keys.
func ParseAudioTitle(rawTitle string, author string) ParsedAudioTitle {
	foldedPunct := normalizeFoldKeepPunct(rawTitle)
	authorFolded := normalizeAuthorFolded(author, "")

	partNum, rangeStart, isFinal := extractSeriesPartInfoFolded(foldedPunct)

	// Extract pre-part main title if pattern "<Main> - Phần N: <Subtitle>" exists
	subtitleStripped := ""
	if m := prePartSubtitleSplit.FindStringSubmatch(foldedPunct); len(m) >= 2 {
		candidate := stripTitleDecorations(m[1], authorFolded)
		foldedCandidate := foldText(candidate)
		nonBoil, dist, words := extractTokensFromFolded(foldedCandidate)
		if len(words) >= 2 && totalCharLen(nonBoil) >= 8 && len(dist) >= 1 {
			subtitleStripped = foldedCandidate
		}
	}

	stripped := stripTitleDecorations(foldedPunct, authorFolded)
	if stripped == "" {
		stripped = foldedPunct
	}
	foldedBase := foldText(stripped)

	foldedCore := foldedBase
	if m := leadingGenrePrefixRe.FindString(stripped); m != "" {
		candidate := foldText(strings.TrimSpace(stripped[len(m):]))
		_, dist, words := extractTokensFromFolded(candidate)
		if len(words) >= 2 && len(dist) >= 2 {
			foldedCore = candidate
		}
	}

	nonBoil, dist, words := extractTokensFromFolded(foldedBase)

	return ParsedAudioTitle{
		BaseTitle:            stripped,
		FoldedBaseTitle:      foldedBase,
		FoldedCoreTitle:      foldedCore,
		SubtitleStrippedBase: subtitleStripped,
		PartNumber:           partNum,
		RangeStart:           rangeStart,
		IsFinalPart:          isFinal,
		NonBoilerplateTokens: nonBoil,
		DistinctiveTokens:    dist,
		WordSlice:            words,
	}
}

func totalCharLen(tokens []string) int {
	n := 0
	for _, t := range tokens {
		n += len([]rune(t))
	}
	return n
}

func normalizeAuthorFolded(author, channel string) string {
	raw := strings.TrimSpace(author)
	if raw == "" {
		raw = strings.TrimSpace(channel)
	}
	folded := foldText(raw)
	if folded == "" || genericAuthors[folded] {
		return ""
	}
	return folded
}

func normalizeCategoryFolded(catName string) string {
	folded := foldText(catName)
	if folded == "" || folded == "chung" {
		return ""
	}
	return folded
}

func extractSpecificTagsFolded(tags []string) []string {
	seen := make(map[string]bool, len(tags))
	out := make([]string, 0, len(tags))
	for _, raw := range tags {
		cleaned := foldText(strings.TrimPrefix(strings.TrimSpace(raw), "#"))
		if cleaned == "" || genericTagsFolded[cleaned] || seen[cleaned] {
			continue
		}
		seen[cleaned] = true
		out = append(out, cleaned)
	}
	return out
}

func longestCommonWordPhraseWords(wordsA, wordsB []string) []string {
	if len(wordsA) == 0 || len(wordsB) == 0 {
		return nil
	}
	bestLen := 0
	bestEndIdx := 0
	prev := make([]int, len(wordsB)+1)
	for i := 1; i <= len(wordsA); i++ {
		for j := len(wordsB); j >= 1; j-- {
			if wordsA[i-1] == wordsB[j-1] {
				l := prev[j-1] + 1
				prev[j] = l
				if l > bestLen {
					bestLen = l
					bestEndIdx = i
				}
			} else {
				prev[j] = 0
			}
		}
	}
	if bestLen == 0 {
		return nil
	}
	return wordsA[bestEndIdx-bestLen : bestEndIdx]
}

func countSharedTokens(a, b []string) int {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	setB := make(map[string]bool, len(b))
	for _, t := range b {
		setB[t] = true
	}
	count := 0
	for _, t := range a {
		if setB[t] {
			count++
		}
	}
	return count
}

func checkSameSeries(cur, cand ParsedAudioTitle, sameAuthor bool) bool {
	// Rule S1: Exact base / core / pre-part-subtitle match
	if cur.FoldedBaseTitle != "" && cur.FoldedBaseTitle == cand.FoldedBaseTitle {
		nonBoilChars := totalCharLen(cur.NonBoilerplateTokens)
		if (nonBoilChars >= 6 && len(cur.DistinctiveTokens) >= 1) ||
			(len(cur.WordSlice) >= 3 && nonBoilChars >= 12) {
			return true
		}
	}
	if cur.FoldedCoreTitle != "" && cur.FoldedCoreTitle == cand.FoldedCoreTitle {
		nonBoil, dist, words := extractTokensFromFolded(cur.FoldedCoreTitle)
		if len(words) >= 2 && totalCharLen(nonBoil) >= 8 && len(dist) >= 1 {
			return true
		}
	}
	if cur.SubtitleStrippedBase != "" && cand.SubtitleStrippedBase != "" && cur.SubtitleStrippedBase == cand.SubtitleStrippedBase {
		return true
	}
	if cur.SubtitleStrippedBase != "" && (cur.SubtitleStrippedBase == cand.FoldedBaseTitle || cur.SubtitleStrippedBase == cand.FoldedCoreTitle) {
		return true
	}
	if cand.SubtitleStrippedBase != "" && (cand.SubtitleStrippedBase == cur.FoldedBaseTitle || cand.SubtitleStrippedBase == cur.FoldedCoreTitle) {
		return true
	}

	bothHaveParts := (cur.PartNumber != nil || cur.RangeStart != nil || cur.IsFinalPart) &&
		(cand.PartNumber != nil || cand.RangeStart != nil || cand.IsFinalPart)

	// Rule S2: Containment / prefix match using core or subtitle-stripped variants
	curVariants := []string{cur.FoldedCoreTitle}
	if cur.SubtitleStrippedBase != "" {
		curVariants = append(curVariants, cur.SubtitleStrippedBase)
	}
	candVariants := []string{cand.FoldedCoreTitle}
	if cand.SubtitleStrippedBase != "" {
		candVariants = append(candVariants, cand.SubtitleStrippedBase)
	}

	for _, va := range curVariants {
		if va == "" {
			continue
		}
		for _, vb := range candVariants {
			if vb == "" {
				continue
			}
			shorter, longer := va, vb
			if len(vb) < len(va) {
				shorter, longer = vb, va
			}
			if !strings.Contains(longer, shorter) {
				continue
			}
			// Require word boundary containment
			if longer != shorter &&
				!strings.HasPrefix(longer, shorter+" ") &&
				!strings.HasSuffix(longer, " "+shorter) &&
				!strings.Contains(longer, " "+shorter+" ") {
				continue
			}
			nonBoil, dist, words := extractTokensFromFolded(shorter)
			coverage := float64(len([]rune(shorter))) / math.Max(1, float64(len([]rune(longer))))
			minCoverage := 0.55
			if sameAuthor || bothHaveParts {
				minCoverage = 0.40
			}
			if len(words) >= 2 && totalCharLen(nonBoil) >= 8 && len(dist) >= 2 && coverage >= minCoverage {
				return true
			}
		}
	}

	// Rule S3: Longest common contiguous word phrase
	lcsWords := longestCommonWordPhraseWords(cur.WordSlice, cand.WordSlice)
	if len(lcsWords) >= 3 {
		lcsJoined := strings.Join(lcsWords, " ")
		mTokens, dTokens, _ := extractTokensFromFolded(lcsJoined)
		minWordCount := math.Min(float64(len(cur.NonBoilerplateTokens)), float64(len(cand.NonBoilerplateTokens)))
		maxWordCount := math.Max(float64(len(cur.NonBoilerplateTokens)), float64(len(cand.NonBoilerplateTokens)))
		if minWordCount > 0 {
			minRatio := float64(len(mTokens)) / minWordCount
			maxRatio := float64(len(mTokens)) / math.Max(1, maxWordCount)
			distChars := totalCharLen(dTokens)
			if sameAuthor {
				if len(mTokens) >= 3 && distChars >= 10 && len(dTokens) >= 2 && minRatio >= 0.55 && maxRatio >= 0.50 {
					return true
				}
			} else {
				if len(mTokens) >= 4 && totalCharLen(mTokens) >= 14 && distChars >= 10 && len(dTokens) >= 2 && minRatio >= 0.70 && maxRatio >= 0.55 {
					return true
				}
			}
		}
	}

	// Rule S4: High token Dice similarity
	sharedNon := countSharedTokens(cur.NonBoilerplateTokens, cand.NonBoilerplateTokens)
	sharedDist := countSharedTokens(cur.DistinctiveTokens, cand.DistinctiveTokens)
	denom := len(cur.NonBoilerplateTokens) + len(cand.NonBoilerplateTokens)
	if denom > 0 && sharedNon >= 4 && sharedDist >= 2 {
		dice := float64(2*sharedNon) / float64(denom)
		if sameAuthor {
			thresh := 0.72
			if bothHaveParts {
				thresh = 0.68
			}
			if dice >= thresh {
				return true
			}
		} else if dice >= 0.82 {
			return true
		}
	}

	return false
}

type seriesGroupEntry struct {
	audio      domain.Audio
	parsed     ParsedAudioTitle
	isCurrent  bool
	matchIndex int
	partNum    *int
	seqOrder   int
	hasSeq     bool
	isFinal    bool
}

func orderSeriesEntriesCircularly(currentAudio domain.Audio, curParsed ParsedAudioTitle, entries []seriesGroupEntry) ([]seriesGroupEntry, int, *int) {
	if len(entries) == 0 {
		return nil, 0, curParsed.PartNumber
	}

	all := make([]seriesGroupEntry, 0, len(entries)+1)
	curSeqOrder := 0
	curHasSeq := false
	if curParsed.PartNumber != nil {
		curSeqOrder = *curParsed.PartNumber
		curHasSeq = true
	} else if curParsed.RangeStart != nil {
		curSeqOrder = *curParsed.RangeStart
		curHasSeq = true
	}
	all = append(all, seriesGroupEntry{
		audio:     currentAudio,
		parsed:    curParsed,
		isCurrent: true,
		partNum:   curParsed.PartNumber,
		seqOrder:  curSeqOrder,
		hasSeq:    curHasSeq,
		isFinal:   curParsed.IsFinalPart,
	})
	all = append(all, entries...)

	hasLaterExplicitPart := false
	for _, e := range all {
		if (e.parsed.PartNumber != nil && *e.parsed.PartNumber >= 2) ||
			(e.parsed.RangeStart != nil && *e.parsed.RangeStart >= 2) ||
			e.isFinal {
			hasLaterExplicitPart = true
			break
		}
	}

	// Infer implicit Part 1 when sibling parts >= 2 exist
	if hasLaterExplicitPart {
		for i := range all {
			if !all[i].hasSeq && !all[i].isFinal {
				one := 1
				all[i].hasSeq = true
				all[i].seqOrder = 1
				if all[i].partNum == nil {
					all[i].partNum = &one
				}
			}
		}
	}

	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.isFinal != b.isFinal {
			return !a.isFinal
		}
		if a.hasSeq != b.hasSeq {
			return a.hasSeq
		}
		if a.hasSeq && b.hasSeq && a.seqOrder != b.seqOrder {
			return a.seqOrder < b.seqOrder
		}
		if !a.audio.CreatedAt.IsZero() && !b.audio.CreatedAt.IsZero() && !a.audio.CreatedAt.Equal(b.audio.CreatedAt) {
			return a.audio.CreatedAt.Before(b.audio.CreatedAt)
		}
		return a.audio.ID < b.audio.ID
	})

	curIdx := 0
	var resolvedCurrentPart *int
	for i, e := range all {
		if e.isCurrent {
			curIdx = i
			resolvedCurrentPart = e.partNum
			break
		}
	}

	ordered := make([]seriesGroupEntry, 0, len(entries))
	// Later parts ascending
	for i := curIdx + 1; i < len(all); i++ {
		ordered = append(ordered, all[i])
	}
	laterCount := len(all) - 1 - curIdx
	// Earlier (smaller) parts ascending
	for i := 0; i < curIdx; i++ {
		ordered = append(ordered, all[i])
	}
	return ordered, laterCount, resolvedCurrentPart
}

// RankRelatedAudios computes 4-tier related audio matches with complete series recall and circular part continuation ordering.
func RankRelatedAudios(current domain.Audio, candidates []domain.Audio, limit int) RelatedAudiosResult {
	if len(candidates) == 0 {
		return RelatedAudiosResult{Matches: []RelatedAudioMatch{}}
	}

	curAuthor := normalizeAuthorFolded(current.Author, current.ChannelID)
	curParsed := ParseAudioTitle(current.Title, current.Author)
	curTags := extractSpecificTagsFolded(current.TagNames)
	curTagSet := make(map[string]bool, len(curTags))
	for _, t := range curTags {
		curTagSet[t] = true
	}
	curCatName := normalizeCategoryFolded(current.CategoryName)
	if curCatName == "" && current.Category != nil {
		curCatName = normalizeCategoryFolded(current.Category.Name)
	}

	type rawCandidate struct {
		audio        domain.Audio
		parsed       ParsedAudioTitle
		reasons      []string
		score        int
		isSameSeries bool
		sameAuthor   bool
	}

	seen := make(map[uint]bool, len(candidates))
	var sameAuthorSeries []seriesGroupEntry
	var crossAuthorSeries []seriesGroupEntry
	var seriesRawMatches []rawCandidate
	var nonSeriesMatches []RelatedAudioMatch

	for _, cand := range candidates {
		if cand.ID == 0 || cand.ID == current.ID || seen[cand.ID] {
			continue
		}
		seen[cand.ID] = true

		candAuthor := normalizeAuthorFolded(cand.Author, cand.ChannelID)
		sameAuthorExact := curAuthor != "" && candAuthor != "" && curAuthor == candAuthor
		sameAuthorSub := false
		if !sameAuthorExact && curAuthor != "" && candAuthor != "" {
			shorter := math.Min(float64(len([]rune(curAuthor))), float64(len([]rune(candAuthor))))
			if shorter >= 5 && (strings.Contains(curAuthor, candAuthor) || strings.Contains(candAuthor, curAuthor)) {
				sameAuthorSub = true
			}
		}

		candParsed := ParseAudioTitle(cand.Title, cand.Author)
		isSeries := checkSameSeries(curParsed, candParsed, sameAuthorExact)

		reasons := make([]string, 0, 5)
		if isSeries {
			reasons = append(reasons, "series", "title")
		}

		// Check distinctive title similarity for Tier 2 if not already same-series
		hasTitleSimilarity := false
		titleSimScore := 0
		if !isSeries && len(curParsed.DistinctiveTokens) > 0 && len(candParsed.DistinctiveTokens) > 0 {
			sharedDist := countSharedTokens(curParsed.DistinctiveTokens, candParsed.DistinctiveTokens)
			if sharedDist >= 2 {
				dice := float64(2*sharedDist) / float64(len(curParsed.DistinctiveTokens)+len(candParsed.DistinctiveTokens))
				lcsWords := longestCommonWordPhraseWords(curParsed.WordSlice, candParsed.WordSlice)
				_, lcsDist, _ := extractTokensFromFolded(strings.Join(lcsWords, " "))
				if dice >= 0.35 || sharedDist >= 3 || (len(lcsDist) >= 2 && totalCharLen(lcsDist) >= 8) {
					hasTitleSimilarity = true
					bonus := sharedDist * 30
					if bonus > 120 {
						bonus = 120
					}
					titleSimScore = 200 + bonus
					reasons = append(reasons, "title")
				}
			}
		}

		authorScore := 0
		if sameAuthorExact {
			authorScore = 55
			reasons = append(reasons, "author")
		} else if sameAuthorSub {
			authorScore = 25
			reasons = append(reasons, "author")
		}

		tagScore := 0
		tagOverlapCount := 0
		if len(curTagSet) > 0 {
			candTags := extractSpecificTagsFolded(cand.TagNames)
			for _, t := range candTags {
				if curTagSet[t] {
					tagOverlapCount++
					if curCatName != "" && t == curCatName {
						tagScore += 14
					} else {
						tagScore += 24
					}
				}
			}
			if tagScore > 70 {
				tagScore = 70
			}
			if tagOverlapCount > 0 {
				reasons = append(reasons, "tag")
			}
		}

		candCatName := normalizeCategoryFolded(cand.CategoryName)
		if candCatName == "" && cand.Category != nil {
			candCatName = normalizeCategoryFolded(cand.Category.Name)
		}
		categoryMatched := (current.CategoryID > 0 && cand.CategoryID == current.CategoryID) ||
			(curCatName != "" && candCatName == curCatName)
		categoryScore := 0
		if categoryMatched {
			categoryScore = 30
			reasons = append(reasons, "category")
		}

		if isSeries {
			idx := len(seriesRawMatches)
			seriesRawMatches = append(seriesRawMatches, rawCandidate{
				audio:        cand,
				parsed:       candParsed,
				reasons:      reasons,
				isSameSeries: true,
				sameAuthor:   sameAuthorExact,
			})
			seqOrder := 0
			hasSeq := false
			if candParsed.PartNumber != nil {
				seqOrder = *candParsed.PartNumber
				hasSeq = true
			} else if candParsed.RangeStart != nil {
				seqOrder = *candParsed.RangeStart
				hasSeq = true
			}
			entry := seriesGroupEntry{
				audio:      cand,
				parsed:     candParsed,
				matchIndex: idx,
				partNum:    candParsed.PartNumber,
				seqOrder:   seqOrder,
				hasSeq:     hasSeq,
				isFinal:    candParsed.IsFinalPart,
			}
			if curAuthor == "" || sameAuthorExact {
				sameAuthorSeries = append(sameAuthorSeries, entry)
			} else {
				crossAuthorSeries = append(crossAuthorSeries, entry)
			}
			continue
		}

		totalScore := titleSimScore + authorScore + tagScore + categoryScore
		if (sameAuthorExact || sameAuthorSub) && categoryMatched {
			totalScore += 15
		}
		if categoryMatched && tagOverlapCount >= 2 {
			totalScore += 10
		}
		if totalScore <= 0 || len(reasons) == 0 {
			continue
		}

		tier := 4
		primaryLabel := "Cùng thể loại"
		if hasTitleSimilarity {
			tier = 2
			primaryLabel = "Cùng tên"
		} else if authorScore > 0 {
			tier = 3
			primaryLabel = "Cùng tác giả"
		} else if tagOverlapCount > 0 {
			tier = 3
			primaryLabel = "Cùng thẻ"
		}

		nonSeriesMatches = append(nonSeriesMatches, RelatedAudioMatch{
			Audio:        cand,
			Score:        totalScore,
			Tier:         tier,
			Reasons:      reasons,
			PrimaryLabel: primaryLabel,
			IsSameSeries: false,
		})
	}

	var tier1Matches []RelatedAudioMatch
	var resolvedCurrentPart *int = curParsed.PartNumber

	buildSeriesMatches := func(entries []seriesGroupEntry, baseScore int) {
		if len(entries) == 0 {
			return
		}
		ordered, laterCount, curPart := orderSeriesEntriesCircularly(current, curParsed, entries)
		if curPart != nil && resolvedCurrentPart == nil {
			resolvedCurrentPart = curPart
		}

		curSeq := 0
		curHasSeq := false
		if curPart != nil {
			curSeq = *curPart
			curHasSeq = true
		} else if curParsed.RangeStart != nil {
			curSeq = *curParsed.RangeStart
			curHasSeq = true
		}

		for rankIdx, e := range ordered {
			raw := seriesRawMatches[e.matchIndex]
			rel := "earlier"
			if e.hasSeq && curHasSeq && e.seqOrder == curSeq && e.isFinal == curParsed.IsFinalPart {
				rel = "same"
			} else if rankIdx < laterCount {
				if rankIdx == 0 {
					rel = "next"
				} else {
					rel = "later"
				}
			} else if rankIdx == len(ordered)-1 {
				rel = "prev"
			}

			tier1Matches = append(tier1Matches, RelatedAudioMatch{
				Audio:        raw.audio,
				Score:        baseScore - rankIdx,
				Tier:         1,
				Reasons:      raw.reasons,
				PrimaryLabel: "Cùng bộ",
				IsSameSeries: true,
				PartNumber:   e.partNum,
				PartRelation: rel,
			})
		}
	}

	buildSeriesMatches(sameAuthorSeries, 1100)
	buildSeriesMatches(crossAuthorSeries, 950)

	sort.Slice(nonSeriesMatches, func(i, j int) bool {
		a, b := nonSeriesMatches[i], nonSeriesMatches[j]
		if a.Tier != b.Tier {
			return a.Tier < b.Tier
		}
		if a.Score != b.Score {
			return a.Score > b.Score
		}
		if a.Audio.ViewCount != b.Audio.ViewCount {
			return a.Audio.ViewCount > b.Audio.ViewCount
		}
		return a.Audio.ID > b.Audio.ID
	})

	all := make([]RelatedAudioMatch, 0, len(tier1Matches)+len(nonSeriesMatches))
	all = append(all, tier1Matches...)
	all = append(all, nonSeriesMatches...)

	if limit > 0 {
		effLimit := limit
		if len(tier1Matches) > effLimit {
			effLimit = len(tier1Matches)
		}
		if len(all) > effLimit {
			all = all[:effLimit]
		}
	}

	return RelatedAudiosResult{
		Matches:           all,
		SeriesCount:       len(tier1Matches),
		CurrentPartNumber: resolvedCurrentPart,
	}
}
