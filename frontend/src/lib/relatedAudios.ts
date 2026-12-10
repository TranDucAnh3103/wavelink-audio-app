import { AudioItem } from '@/types';
import { extractSeriesBaseTitle, extractSeriesPartInfo } from '@/lib/seriesGrouping';

export type RelatedFilterMode = 'all' | 'series' | 'title' | 'author' | 'tag' | 'category';
export type RelatedReason = 'series' | 'title' | 'author' | 'tag' | 'category';
export type RelatedPartRelation = 'next' | 'prev' | 'later' | 'earlier' | 'same';

export interface RelatedAudioMatch {
  audio: AudioItem;
  score: number;
  tier: number;
  reasons: RelatedReason[];
  primaryLabel: string;
  isSameSeries: boolean;
  partNumber?: number;
  partRelation?: RelatedPartRelation;
}

interface ParsedTitle {
  baseTitle: string;
  foldedBaseTitle: string;
  foldedCoreTitle: string;
  subtitleStrippedBase: string;
  partNumber: number | null;
  rangeStart: number | null;
  isFinalPart: boolean;
  nonBoilerplateTokens: string[];
  distinctiveTokens: string[];
  wordSlice: string[];
}

const GENERIC_AUTHORS = new Set([
  'chua ro',
  'official',
  'youtube creator',
  'unknown',
  'admin',
]);

const GENERIC_TAGS_FOLDED = new Set([
  'full',
  'truyen full',
  'tron bo',
  'ban full',
  'hoan thanh',
  'hoan',
  'end',
  'ket thuc',
  'het',
  'audio',
  'truyen audio',
  'audio truyen',
  'truyen',
  'nghe truyen',
  'doc truyen',
  'truyen hay',
  'hay',
  'moi',
  'moi nhat',
  'hot',
  'top',
  'review',
  'tom tat',
  'thuyet minh',
  'vietsub',
  'youtube',
  'podcast',
  'radio',
  'dai tap',
  'nhieu tap',
  'tap full',
  'chung',
]);

const BOILERPLATE_WORDS_FOLDED = new Set([
  'full',
  'tron',
  'bo',
  'truyen',
  'audio',
  'tap',
  'phan',
  'chuong',
  'quyen',
  'hoi',
  'part',
  'ep',
  'episode',
  'vol',
  'volume',
  'season',
  'review',
  'tom',
  'tat',
  'nghe',
  'doc',
  'hay',
  'nhat',
  'cuoi',
  'end',
  'het',
  'hoan',
  'thanh',
  'ket',
  'thuc',
  'ban',
  'thuyet',
  'minh',
  'vietsub',
  'official',
  'channel',
  'kenh',
  'p',
  'q',
  'c',
  'ch',
  's',
  'va',
  'den',
  'cua',
  'la',
  'trong',
  'voi',
  'cho',
  'mot',
  'nhung',
  'cac',
  'khi',
  'duoc',
  'khong',
  'nay',
  'kia',
  'of',
  'to',
  'the',
  'and',
  'in',
]);

const GENERIC_GENRE_TOKENS_FOLDED = new Set([
  'xuyen',
  'he',
  'thong',
  'tien',
  'hiep',
  'tu',
  'chan',
  'huyen',
  'do',
  'thi',
  'trong',
  'sinh',
  'cao',
  'vo',
  'mat',
  'the',
  'kiem',
  'ngon',
  'tinh',
  'linh',
  'di',
  'kinh',
  'khoa',
  'vong',
  'du',
  'hai',
  'huoc',
  'co',
  'dai',
  'lich',
  'su',
  'quan',
  'dong',
  'nhan',
  'luyen',
  'thuc',
  'chuyen',
  'chuc',
  'phe',
  'vat',
  'sieu',
  'cap',
  'nguoi',
]);

const LEADING_GENRE_PREFIX_RE =
  /^(?:(?:xuyen\s*khong|he\s*thong|tien\s*hiep|huyen\s*huyen|do\s*thi|trong\s*sinh|cao\s*vo|tu\s*tien|kiem\s*hiep|ngon\s*tinh|mat\s*the|linh\s*di|khoa\s*huyen|vong\s*du|co\s*dai|dong\s*nhan|tu\s*chan|vo\s*hiep|hai\s*huoc|lich\s*su|quan\s*su)\s*){1,3}(?:[:|\-–—•/]+\s*|\s+)/i;

const PRE_PART_SUBTITLE_SPLIT_RE =
  /^(.+?)\s*(?:[\-|–—:/•]+\s*|\(\s*|\[\s*)(?:phan|part|quyen|season|vol(?:ume)?|p|q)\s*\.?\s*\d{1,3}(?:\s*(?:\/|of)\s*\d{1,3})?(?:\s*[\])])?\s*[:\-–—|•/]+\s*.+$/i;

function foldVietnamese(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function normalizeFoldedText(value: string): string {
  return foldVietnamese(value)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUnicodeBrackets(value: string): string {
  return (value || '')
    .replace(/[【『「［]/g, '[')
    .replace(/[】』」］]/g, ']')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}

function stripTrailingAuthor(title: string, authorFolded: string): string {
  if (!authorFolded || authorFolded.length < 4) return title;
  for (const sep of ['|', '-', '–', '—', '/', '•']) {
    const idx = title.lastIndexOf(sep);
    if (idx > 0) {
      const tail = normalizeFoldedText(title.slice(idx + sep.length));
      if (tail === authorFolded) {
        return title.slice(0, idx).trim();
      }
    }
  }
  return title;
}

function extractTokenSets(folded: string): {
  nonBoilerplate: string[];
  distinctive: string[];
  words: string[];
} {
  if (!folded) {
    return { nonBoilerplate: [], distinctive: [], words: [] };
  }
  const rawWords = folded.split(' ').filter(Boolean);
  const words: string[] = [];
  const nonBoilerplate: string[] = [];
  const distinctive: string[] = [];
  const seenNon = new Set<string>();
  const seenDist = new Set<string>();

  for (const w of rawWords) {
    words.push(w);
    if (/^\d+$/.test(w) || BOILERPLATE_WORDS_FOLDED.has(w)) continue;
    if (!seenNon.has(w)) {
      seenNon.add(w);
      nonBoilerplate.push(w);
    }
    if (w.length >= 2 && !GENERIC_GENRE_TOKENS_FOLDED.has(w) && !seenDist.has(w)) {
      seenDist.add(w);
      distinctive.push(w);
    }
  }
  return { nonBoilerplate, distinctive, words };
}

function totalCharLen(tokens: string[]): number {
  return tokens.reduce((sum, t) => sum + t.length, 0);
}

function normalizeAuthor(audio: AudioItem): string {
  const raw = normalizeFoldedText(audio.author || audio.channel || '');
  if (!raw || GENERIC_AUTHORS.has(raw)) return '';
  return raw;
}

function normalizeCategoryName(audio: AudioItem): string {
  const raw = normalizeFoldedText(audio.categoryName || '');
  if (!raw || raw === 'chung') return '';
  return raw;
}

function extractSpecificTags(audio: AudioItem): string[] {
  const rawTags = Array.isArray(audio.tags) ? audio.tags : [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of rawTags) {
    const raw =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object' && 'name' in item
          ? String((item as { name?: unknown }).name ?? '')
          : '';
    const cleaned = normalizeFoldedText(raw.replace(/^#/, ''));
    if (!cleaned || GENERIC_TAGS_FOLDED.has(cleaned) || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }

  return result;
}

function parseAudioTitle(rawTitle: string, author: string): ParsedTitle {
  const normalizedTitle = normalizeUnicodeBrackets(rawTitle || '').replace(/\s+/g, ' ').trim();
  const foldedPunct = foldVietnamese(normalizedTitle);
  const authorFolded = normalizeFoldedText(author);
  const partInfo = extractSeriesPartInfo(normalizedTitle);

  let subtitleStrippedBase = '';
  const subMatch = foldedPunct.match(PRE_PART_SUBTITLE_SPLIT_RE);
  if (subMatch?.[1]) {
    const cand = normalizeFoldedText(extractSeriesBaseTitle(stripTrailingAuthor(subMatch[1], authorFolded)));
    const { nonBoilerplate, distinctive, words } = extractTokenSets(cand);
    if (words.length >= 2 && totalCharLen(nonBoilerplate) >= 8 && distinctive.length >= 1) {
      subtitleStrippedBase = cand;
    }
  }

  const withoutAuthor = stripTrailingAuthor(normalizedTitle, authorFolded);
  const baseTitle = extractSeriesBaseTitle(withoutAuthor) || normalizedTitle;
  const foldedBaseTitle = normalizeFoldedText(baseTitle);
  const foldedBasePunct = foldVietnamese(baseTitle);

  let foldedCoreTitle = foldedBaseTitle;
  const genreMatch = foldedBasePunct.match(LEADING_GENRE_PREFIX_RE);
  if (genreMatch) {
    const candidate = normalizeFoldedText(foldedBasePunct.slice(genreMatch[0].length));
    const { distinctive, words } = extractTokenSets(candidate);
    if (words.length >= 2 && distinctive.length >= 2) {
      foldedCoreTitle = candidate;
    }
  }

  const { nonBoilerplate, distinctive, words } = extractTokenSets(foldedBaseTitle);

  return {
    baseTitle,
    foldedBaseTitle,
    foldedCoreTitle,
    subtitleStrippedBase,
    partNumber: partInfo.partNumber,
    rangeStart: partInfo.rangeStart,
    isFinalPart: partInfo.isFinalPart,
    nonBoilerplateTokens: nonBoilerplate,
    distinctiveTokens: distinctive,
    wordSlice: words,
  };
}

function longestCommonWordPhraseWords(wordsA: string[], wordsB: string[]): string[] {
  if (wordsA.length === 0 || wordsB.length === 0) return [];
  let bestLen = 0;
  let bestEndIdx = 0;
  const prev = new Array<number>(wordsB.length + 1).fill(0);

  for (let i = 1; i <= wordsA.length; i++) {
    for (let j = wordsB.length; j >= 1; j--) {
      if (wordsA[i - 1] === wordsB[j - 1]) {
        const len = prev[j - 1] + 1;
        prev[j] = len;
        if (len > bestLen) {
          bestLen = len;
          bestEndIdx = i;
        }
      } else {
        prev[j] = 0;
      }
    }
  }

  if (bestLen === 0) return [];
  return wordsA.slice(bestEndIdx - bestLen, bestEndIdx);
}

function countSharedTokens(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let count = 0;
  for (const t of a) {
    if (setB.has(t)) count += 1;
  }
  return count;
}

function checkSameSeries(cur: ParsedTitle, cand: ParsedTitle, sameAuthor: boolean): boolean {
  // Rule S1: Exact base / core / pre-part-subtitle match
  if (cur.foldedBaseTitle && cur.foldedBaseTitle === cand.foldedBaseTitle) {
    const nonBoilChars = totalCharLen(cur.nonBoilerplateTokens);
    if (
      (nonBoilChars >= 6 && cur.distinctiveTokens.length >= 1) ||
      (cur.wordSlice.length >= 3 && nonBoilChars >= 12)
    ) {
      return true;
    }
  }
  if (cur.foldedCoreTitle && cur.foldedCoreTitle === cand.foldedCoreTitle) {
    const { nonBoilerplate, distinctive, words } = extractTokenSets(cur.foldedCoreTitle);
    if (words.length >= 2 && totalCharLen(nonBoilerplate) >= 8 && distinctive.length >= 1) {
      return true;
    }
  }
  if (
    cur.subtitleStrippedBase &&
    cand.subtitleStrippedBase &&
    cur.subtitleStrippedBase === cand.subtitleStrippedBase
  ) {
    return true;
  }
  if (
    cur.subtitleStrippedBase &&
    (cur.subtitleStrippedBase === cand.foldedBaseTitle ||
      cur.subtitleStrippedBase === cand.foldedCoreTitle)
  ) {
    return true;
  }
  if (
    cand.subtitleStrippedBase &&
    (cand.subtitleStrippedBase === cur.foldedBaseTitle ||
      cand.subtitleStrippedBase === cur.foldedCoreTitle)
  ) {
    return true;
  }

  const bothHaveParts =
    (cur.partNumber !== null || cur.rangeStart !== null || cur.isFinalPart) &&
    (cand.partNumber !== null || cand.rangeStart !== null || cand.isFinalPart);

  // Rule S2: Containment / prefix match using core or subtitle-stripped variants
  const curVariants = [cur.foldedCoreTitle, cur.subtitleStrippedBase].filter(Boolean);
  const candVariants = [cand.foldedCoreTitle, cand.subtitleStrippedBase].filter(Boolean);

  for (const va of curVariants) {
    for (const vb of candVariants) {
      const shorter = va.length <= vb.length ? va : vb;
      const longer = va.length <= vb.length ? vb : va;
      if (!longer.includes(shorter)) continue;
      if (
        longer !== shorter &&
        !longer.startsWith(`${shorter} `) &&
        !longer.endsWith(` ${shorter}`) &&
        !longer.includes(` ${shorter} `)
      ) {
        continue;
      }
      const { nonBoilerplate, distinctive, words } = extractTokenSets(shorter);
      const coverage = shorter.length / Math.max(1, longer.length);
      const minCoverage = sameAuthor || bothHaveParts ? 0.4 : 0.55;
      if (
        words.length >= 2 &&
        totalCharLen(nonBoilerplate) >= 8 &&
        distinctive.length >= 2 &&
        coverage >= minCoverage
      ) {
        return true;
      }
    }
  }

  // Rule S3: Longest common contiguous word phrase
  const lcsWords = longestCommonWordPhraseWords(cur.wordSlice, cand.wordSlice);
  if (lcsWords.length >= 3) {
    const { nonBoilerplate: mTokens, distinctive: dTokens } = extractTokenSets(lcsWords.join(' '));
    const minWordCount = Math.min(cur.nonBoilerplateTokens.length, cand.nonBoilerplateTokens.length);
    const maxWordCount = Math.max(cur.nonBoilerplateTokens.length, cand.nonBoilerplateTokens.length);
    if (minWordCount > 0) {
      const minRatio = mTokens.length / minWordCount;
      const maxRatio = mTokens.length / Math.max(1, maxWordCount);
      const distChars = totalCharLen(dTokens);
      if (sameAuthor) {
        if (
          mTokens.length >= 3 &&
          distChars >= 10 &&
          dTokens.length >= 2 &&
          minRatio >= 0.55 &&
          maxRatio >= 0.5
        ) {
          return true;
        }
      } else if (
        mTokens.length >= 4 &&
        totalCharLen(mTokens) >= 14 &&
        distChars >= 10 &&
        dTokens.length >= 2 &&
        minRatio >= 0.7 &&
        maxRatio >= 0.55
      ) {
        return true;
      }
    }
  }

  // Rule S4: High token Dice similarity
  const sharedNon = countSharedTokens(cur.nonBoilerplateTokens, cand.nonBoilerplateTokens);
  const sharedDist = countSharedTokens(cur.distinctiveTokens, cand.distinctiveTokens);
  const denom = cur.nonBoilerplateTokens.length + cand.nonBoilerplateTokens.length;
  if (denom > 0 && sharedNon >= 4 && sharedDist >= 2) {
    const dice = (2 * sharedNon) / denom;
    if (sameAuthor) {
      const thresh = bothHaveParts ? 0.68 : 0.72;
      if (dice >= thresh) return true;
    } else if (dice >= 0.82) {
      return true;
    }
  }

  return false;
}

interface SeriesGroupEntry {
  audio: AudioItem;
  parsed: ParsedTitle;
  isCurrent: boolean;
  matchIndex: number;
  partNum: number | null;
  seqOrder: number;
  hasSeq: boolean;
  isFinal: boolean;
}

function parseTimestamp(ts?: string): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function orderSeriesEntriesCircularly(
  currentAudio: AudioItem,
  curParsed: ParsedTitle,
  entries: SeriesGroupEntry[]
): { ordered: SeriesGroupEntry[]; laterCount: number; resolvedCurrentPart: number | null } {
  if (entries.length === 0) {
    return { ordered: [], laterCount: 0, resolvedCurrentPart: curParsed.partNumber };
  }

  const curSeqOrder =
    curParsed.partNumber !== null
      ? curParsed.partNumber
      : curParsed.rangeStart !== null
        ? curParsed.rangeStart
        : 0;
  const curHasSeq = curParsed.partNumber !== null || curParsed.rangeStart !== null;

  const all: SeriesGroupEntry[] = [
    {
      audio: currentAudio,
      parsed: curParsed,
      isCurrent: true,
      matchIndex: -1,
      partNum: curParsed.partNumber,
      seqOrder: curSeqOrder,
      hasSeq: curHasSeq,
      isFinal: curParsed.isFinalPart,
    },
    ...entries.map((e) => ({ ...e })),
  ];

  const hasLaterExplicitPart = all.some(
    (e) =>
      (e.parsed.partNumber !== null && e.parsed.partNumber >= 2) ||
      (e.parsed.rangeStart !== null && e.parsed.rangeStart >= 2) ||
      e.isFinal
  );

  if (hasLaterExplicitPart) {
    for (const e of all) {
      if (!e.hasSeq && !e.isFinal) {
        e.hasSeq = true;
        e.seqOrder = 1;
        if (e.partNum === null) {
          e.partNum = 1;
        }
      }
    }
  }

  all.sort((a, b) => {
    if (a.isFinal !== b.isFinal) return a.isFinal ? 1 : -1;
    if (a.hasSeq !== b.hasSeq) return a.hasSeq ? -1 : 1;
    if (a.hasSeq && b.hasSeq && a.seqOrder !== b.seqOrder) {
      return a.seqOrder - b.seqOrder;
    }
    const ta = parseTimestamp(a.audio.createdAt);
    const tb = parseTimestamp(b.audio.createdAt);
    if (ta > 0 && tb > 0 && ta !== tb) return ta - tb;
    return Number(a.audio.id) - Number(b.audio.id);
  });

  const curIdx = all.findIndex((e) => e.isCurrent);
  const resolvedCurrentPart = curIdx >= 0 ? all[curIdx].partNum : curParsed.partNumber;
  const laterSlice = curIdx >= 0 ? all.slice(curIdx + 1) : all;
  const earlierSlice = curIdx > 0 ? all.slice(0, curIdx) : [];

  return {
    ordered: [...laterSlice, ...earlierSlice],
    laterCount: laterSlice.length,
    resolvedCurrentPart,
  };
}

/**
 * Computes 4-tier scored related audios for `currentAudio`, ranking all same-series parts
 * (both earlier and later than current) at Tier 1 in circular continuation order.
 */
export function getRelatedAudios(
  currentAudio: AudioItem,
  allAudios: AudioItem[]
): RelatedAudioMatch[] {
  if (!currentAudio || !Array.isArray(allAudios) || allAudios.length === 0) {
    return [];
  }

  const currentId = String(currentAudio.id);
  const curAuthor = normalizeAuthor(currentAudio);
  const curParsed = parseAudioTitle(currentAudio.title, currentAudio.author || currentAudio.channel || '');
  const curTags = new Set(extractSpecificTags(currentAudio));
  const curCatId =
    currentAudio.categoryId && Number(currentAudio.categoryId) > 0
      ? Number(currentAudio.categoryId)
      : 0;
  const curCatName = normalizeCategoryName(currentAudio);

  const seenIds = new Set<string>();
  const seriesRaw: Array<{ audio: AudioItem; reasons: RelatedReason[] }> = [];
  const sameAuthorSeries: SeriesGroupEntry[] = [];
  const crossAuthorSeries: SeriesGroupEntry[] = [];
  const nonSeriesMatches: RelatedAudioMatch[] = [];

  for (const candidate of allAudios) {
    if (!candidate) continue;
    const candidateId = String(candidate.id);
    if (candidateId === currentId || seenIds.has(candidateId)) continue;
    seenIds.add(candidateId);

    const candAuthor = normalizeAuthor(candidate);
    const sameAuthorExact = Boolean(curAuthor && candAuthor && curAuthor === candAuthor);
    let sameAuthorSub = false;
    if (!sameAuthorExact && curAuthor && candAuthor) {
      const shorter = Math.min(curAuthor.length, candAuthor.length);
      if (shorter >= 5 && (curAuthor.includes(candAuthor) || candAuthor.includes(curAuthor))) {
        sameAuthorSub = true;
      }
    }

    const candParsed = parseAudioTitle(candidate.title, candidate.author || candidate.channel || '');
    const isSeries = checkSameSeries(curParsed, candParsed, sameAuthorExact);

    const reasons: RelatedReason[] = [];
    if (isSeries) {
      reasons.push('series', 'title');
    }

    let hasTitleSimilarity = false;
    let titleSimScore = 0;
    if (!isSeries && curParsed.distinctiveTokens.length > 0 && candParsed.distinctiveTokens.length > 0) {
      const sharedDist = countSharedTokens(curParsed.distinctiveTokens, candParsed.distinctiveTokens);
      if (sharedDist >= 2) {
        const dice =
          (2 * sharedDist) /
          (curParsed.distinctiveTokens.length + candParsed.distinctiveTokens.length);
        const lcsWords = longestCommonWordPhraseWords(curParsed.wordSlice, candParsed.wordSlice);
        const { distinctive: lcsDist } = extractTokenSets(lcsWords.join(' '));
        if (
          dice >= 0.35 ||
          sharedDist >= 3 ||
          (lcsDist.length >= 2 && totalCharLen(lcsDist) >= 8)
        ) {
          hasTitleSimilarity = true;
          titleSimScore = 200 + Math.min(120, sharedDist * 30);
          reasons.push('title');
        }
      }
    }

    let authorScore = 0;
    if (sameAuthorExact) {
      authorScore = 55;
      reasons.push('author');
    } else if (sameAuthorSub) {
      authorScore = 25;
      reasons.push('author');
    }

    let tagScore = 0;
    let tagOverlapCount = 0;
    if (curTags.size > 0) {
      const candTags = extractSpecificTags(candidate);
      for (const t of candTags) {
        if (curTags.has(t)) {
          tagOverlapCount += 1;
          tagScore += curCatName && t === curCatName ? 14 : 24;
        }
      }
      tagScore = Math.min(70, tagScore);
      if (tagOverlapCount > 0) {
        reasons.push('tag');
      }
    }

    const candCatId =
      candidate.categoryId && Number(candidate.categoryId) > 0 ? Number(candidate.categoryId) : 0;
    const candCatName = normalizeCategoryName(candidate);
    const categoryMatched =
      (curCatId > 0 && candCatId === curCatId) || Boolean(curCatName && candCatName === curCatName);
    const categoryScore = categoryMatched ? 30 : 0;
    if (categoryMatched) {
      reasons.push('category');
    }

    if (isSeries) {
      const idx = seriesRaw.length;
      seriesRaw.push({ audio: candidate, reasons });
      const seqOrder =
        candParsed.partNumber !== null
          ? candParsed.partNumber
          : candParsed.rangeStart !== null
            ? candParsed.rangeStart
            : 0;
      const hasSeq = candParsed.partNumber !== null || candParsed.rangeStart !== null;
      const entry: SeriesGroupEntry = {
        audio: candidate,
        parsed: candParsed,
        isCurrent: false,
        matchIndex: idx,
        partNum: candParsed.partNumber,
        seqOrder,
        hasSeq,
        isFinal: candParsed.isFinalPart,
      };
      if (!curAuthor || sameAuthorExact) {
        sameAuthorSeries.push(entry);
      } else {
        crossAuthorSeries.push(entry);
      }
      continue;
    }

    let totalScore = titleSimScore + authorScore + tagScore + categoryScore;
    if ((sameAuthorExact || sameAuthorSub) && categoryMatched) {
      totalScore += 15;
    }
    if (categoryMatched && tagOverlapCount >= 2) {
      totalScore += 10;
    }
    if (totalScore <= 0 || reasons.length === 0) continue;

    let tier = 4;
    let primaryLabel = 'Cùng thể loại';
    if (hasTitleSimilarity) {
      tier = 2;
      primaryLabel = 'Cùng tên';
    } else if (authorScore > 0) {
      tier = 3;
      primaryLabel = 'Cùng tác giả';
    } else if (tagOverlapCount > 0) {
      tier = 3;
      primaryLabel = 'Cùng thẻ';
    }

    nonSeriesMatches.push({
      audio: candidate,
      score: totalScore,
      tier,
      reasons,
      primaryLabel,
      isSameSeries: false,
    });
  }

  const tier1Matches: RelatedAudioMatch[] = [];

  const appendSeriesGroup = (entries: SeriesGroupEntry[], baseScore: number) => {
    if (entries.length === 0) return;
    const { ordered, laterCount, resolvedCurrentPart } = orderSeriesEntriesCircularly(
      currentAudio,
      curParsed,
      entries
    );

    const curSeq =
      resolvedCurrentPart !== null
        ? resolvedCurrentPart
        : curParsed.rangeStart !== null
          ? curParsed.rangeStart
          : 0;
    const curHasSeq = resolvedCurrentPart !== null || curParsed.rangeStart !== null;

    ordered.forEach((e, rankIdx) => {
      const raw = seriesRaw[e.matchIndex];
      let partRelation: RelatedPartRelation = 'earlier';
      if (e.hasSeq && curHasSeq && e.seqOrder === curSeq && e.isFinal === curParsed.isFinalPart) {
        partRelation = 'same';
      } else if (rankIdx < laterCount) {
        partRelation = rankIdx === 0 ? 'next' : 'later';
      } else if (rankIdx === ordered.length - 1) {
        partRelation = 'prev';
      }

      tier1Matches.push({
        audio: raw.audio,
        score: baseScore - rankIdx,
        tier: 1,
        reasons: raw.reasons,
        primaryLabel: 'Cùng bộ',
        isSameSeries: true,
        ...(e.partNum !== null ? { partNumber: e.partNum } : {}),
        partRelation,
      });
    });
  };

  appendSeriesGroup(sameAuthorSeries, 1100);
  appendSeriesGroup(crossAuthorSeries, 950);

  nonSeriesMatches.sort(
    (a, b) =>
      a.tier - b.tier ||
      b.score - a.score ||
      (b.audio.viewCount || 0) - (a.audio.viewCount || 0) ||
      Number(b.audio.id) - Number(a.audio.id)
  );

  return [...tier1Matches, ...nonSeriesMatches];
}

/**
 * Filters scored related matches by selected filter mode.
 */
export function filterRelatedAudios(
  matches: RelatedAudioMatch[],
  mode: RelatedFilterMode
): RelatedAudioMatch[] {
  if (mode === 'all') return matches;
  if (mode === 'series') {
    return matches.filter((m) => m.isSameSeries || m.reasons.includes('series'));
  }
  return matches.filter((m) => m.reasons.includes(mode));
}
