// The file's type, guessed from its extension as a browser's File.type is.
// The send page sends File.type in META; the command has no browser to ask, so
// it looks the extension up here. The table follows Chromium's primary and
// secondary mappings (net/base/mime_util.cc), which is what most senders'
// pages see. An extension that isn't here gives "", as a browser gives for a
// type it doesn't know.

const TYPES: Readonly<Record<string, string>> = {
  // Documents
  pdf: "application/pdf",
  txt: "text/plain",
  text: "text/plain",
  csv: "text/csv",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
  ps: "application/postscript",
  eps: "application/postscript",
  ai: "application/postscript",
  ics: "text/calendar",
  vcf: "text/vcard",
  // Web
  html: "text/html",
  htm: "text/html",
  shtml: "text/html",
  shtm: "text/html",
  xhtml: "application/xhtml+xml",
  xht: "application/xhtml+xml",
  xhtm: "application/xhtml+xml",
  mht: "multipart/related",
  mhtml: "multipart/related",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  xml: "text/xml",
  xsl: "text/xml",
  wasm: "application/wasm",
  woff: "font/woff",
  woff2: "font/woff2",
  // Images
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  jfif: "image/jpeg",
  pjpeg: "image/jpeg",
  pjp: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  svgz: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
  // Audio
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/x-m4a",
  weba: "audio/webm",
  // Video
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  ogm: "video/ogg",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  mov: "video/quicktime",
  // Archives and certificates
  zip: "application/zip",
  gz: "application/gzip",
  tgz: "application/gzip",
  crt: "application/x-x509-ca-cert",
  cer: "application/x-x509-ca-cert",
  der: "application/x-x509-ca-cert",
  p12: "application/x-pkcs12",
  pfx: "application/x-pkcs12",
};

/** The type a browser would give a file with this name, or "" when it wouldn't know. */
export function fileType(name: string): string {
  const dot = name.lastIndexOf(".");
  // No dot, or only a leading one (.bashrc): no extension.
  if (dot <= 0) {
    return "";
  }
  const extension = name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(TYPES, extension) ? (TYPES[extension] ?? "") : "";
}

/** Every type the table can give, for tests. */
export const FILE_TYPES: readonly string[] = [...new Set(Object.values(TYPES))];
