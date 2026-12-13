export interface Episode {
  id: number;
  audioId?: number;
  episodeNumber: number;
  title: string;
  startSeconds: number;
  endSeconds: number;
  duration?: number;
  completed?: boolean;
  progressPercent?: number;
  positionSeconds?: number;
  isFreePreview?: boolean;
  isLocked?: boolean;
  isVip?: boolean;
}

export interface AudioItem {
  id: number;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string;
  author: string;
  channel?: string;
  description?: string;
  categoryId: number;
  categoryName?: string;
  tags?: string[];
  thumbnailUrl: string;
  totalDurationSeconds: number;
  formattedDuration?: string;
  totalEpisodes: number;
  status?: string; // 'ACTIVE' | 'PRIVATE' | 'HIDDEN'
  streamStatus?: 'UNKNOWN' | 'OK' | 'FAILED';
  audioMime?: string;
  currentEpisodeId?: number;
  currentEpisodeNumber?: number;
  currentEpisodeTitle?: string;
  lastPositionSeconds?: number;
  formattedPosition?: string;
  progressPercent?: number;
  isFavorite?: boolean;
  isVIPOnly?: boolean;
  isVipOnly?: boolean;
  freeEpisodesCount?: number;
  createdBy?: number;
  createdAt?: string;
  updatedAt?: string;
  episodes?: Episode[];
  viewCount?: number;
  completedAll?: boolean;
}

export interface AudioFilter {
  search?: string;
  categoryId?: number | null;
  status?: string | null; // 'all' | 'my' | 'listening' | 'completed' | 'favorite'
  tag?: string;
  page?: number;
  limit?: number;
  pageSize?: number;
  my?: boolean;
  userId?: number | string;
  createdBy?: number | string;
  sort?: string;
  fields?: 'lite' | 'catalog';
  all?: boolean;
}

export interface SuggestedTag {
  id?: number;
  name: string;
  slug: string;
  isNew: boolean;
  score?: number;
}

export interface StoryClassification {
  categoryId: number;
  categoryName: string;
  categorySlug: string;
  categoryConfidence: number;
  reasons?: string[];
  tags: SuggestedTag[];
}

export interface YouTubePreviewData {
  videoId: string;
  title: string;
  author: string;
  durationSeconds: number;
  formattedDuration: string;
  thumbnailUrl: string;
  description?: string;
  keywords?: string[];
  classification?: StoryClassification;
}

export interface ImportYouTubePayload {
  url: string;
  description?: string;
  keywords?: string[];
  categoryId: number;
  tags: string[];
  autoClassify?: boolean;
  blockSizeSeconds?: number;
  durationSeconds?: number;
  isVipOnly?: boolean;
  freeEpisodesCount?: number;
}

export interface ImportResult {
  duplicate?: boolean;
  audio: AudioItem;
}

export interface ImportQuota {
  isGuest: boolean;
  isVipOrAdmin: boolean;
  todayImportCount: number;
  maxImportsPerDay: number;
  remaining: number;
  canImport: boolean;
  reason?: string;
}

export type StreamQuality = 'saver' | 'standard';

export interface StreamTokenResponse {
  streamToken: string;
  videoId: string;
  streamPath: string;
  streamUrl: string;
  expiresAt: string;
  streamStatus?: 'UNKNOWN' | 'OK' | 'FAILED';
  audioMime?: string;
  quality?: StreamQuality;
}

export interface AuthorHighlightSummary {
  name: string;
  audioCount: number;
  totalEpisodes: number;
  totalViews: number;
  sampleThumbnail: string;
}

export interface HomeSummaryData {
  topPopular: AudioItem[];
  marathonPicks: AudioItem[];
  seriesCandidates: AudioItem[];
  topAuthors: AuthorHighlightSummary[];
}

export interface AuthorHighlightSummary {
  name: string;
  audioCount: number;
  totalEpisodes: number;
  totalViews: number;
  sampleThumbnail: string;
}

export interface HomeSummaryData {
  topPopular: AudioItem[];
  marathonPicks: AudioItem[];
  seriesCandidates: AudioItem[];
  topAuthors: AuthorHighlightSummary[];
}

export interface AuthorHighlightSummary {
  name: string;
  audioCount: number;
  totalEpisodes: number;
  totalViews: number;
  sampleThumbnail: string;
}

export interface HomeSummaryData {
  topPopular: AudioItem[];
  marathonPicks: AudioItem[];
  seriesCandidates: AudioItem[];
  topAuthors: AuthorHighlightSummary[];
}
