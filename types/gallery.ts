export interface ImageItem {
  key: string;
  url: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  uploadedAt: string;
  folder: string | null;
  tags: string[];
  exif: string | null;
  favorite: boolean;
  deletedAt: string | null;
  source: string;
}

export type GalleryPage = {
  items: ImageItem[];
  nextCursor: string | null;
  hasMore: boolean;
};
export type GalleryStats = {
  total: number;
  bytes: number;
  favorites: number;
  trash: number;
  today: number;
  tags: { name: string; count: number }[];
  folders: { name: string; count: number }[];
  maxFileSize: number;
  maxFiles: number;
  directR2: boolean;
  publicDomain: string | null;
  transform: boolean;
};
export interface SignedItem {
  key: string;
  signedUrl: string;
  signedHeaders: Record<string, string>;
  publicUrl: string;
  completion?: string;
}
export type View = "all" | "favorites" | "trash" | "keys" | "storage";
