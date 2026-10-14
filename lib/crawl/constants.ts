/** text-embedding-3-small uses the cl100k vocabulary. Keep the chunker on that encoding. */
export const EMBEDDING_ENCODING = "cl100k_base";

export const CRAWL_USER_AGENT = "ConvoqaBot";
export const CHUNK_TOKENS = 800;
export const CHUNK_OVERLAP = 100;
export const HTML_BYTE_LIMIT = 1_500_000;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const BODY_CHAR_LIMIT = 500_000;
export const WORKER_BATCH = 3;
/** Each fetched page queues at most this many new links. The next page continues the list. */
export const MAX_NEW_LINKS_PER_PAGE = 100;
export const STORAGE_BUCKET = "bot-sources";

export const SKIP_PATH_WORDS = [
  "login",
  "signup",
  "account",
  "admin",
  "cart",
  "checkout",
] as const;

export const ASSET_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "css",
  "js",
  "mjs",
  "map",
  "pdf",
  "zip",
  "gz",
  "rar",
  "7z",
  "mp3",
  "mp4",
  "webm",
  "avi",
  "mov",
  "woff",
  "woff2",
  "ttf",
  "eot",
  "xml",
  "json",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
]);
