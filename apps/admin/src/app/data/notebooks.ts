/**
 * Hidden "Notebooks" media data for the admin panel.
 *
 * Shape: { id, title, media: [{ type: "audio" | "video", url }] }
 * `url` is a Google Drive preview link
 * (https://drive.google.com/file/v/<FILE_ID>/preview?hl=en) — placeholders until
 * the owner supplies real file IDs from Drive folder 1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1.
 *
 * Kept as plain TS so admin has no .json import dependency.
 */

export interface NotebookEntry {
  id: string;
  title: string;
  media: MediaItem[];
}

export interface MediaItem {
  type: 'audio' | 'video';
  url: string;
}

/** Drive folder to be backed by real file IDs. */
const DRIVE_FOLDER = '1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1';

export const PLACEHOLDER_AUDIO_ID = 'PLACEHOLDER_ID_1';
export const PLACEHOLDER_VIDEO_ID = 'PLACEHOLDER_VIDEO_ID';

/** Build a standard Drive preview URL from a file ID. */
export function driveUrl(fileId: string): string {
  return `https://drive.google.com/file/v/${fileId}/preview?hl=en`;
}

export const NOTEBOOKS: NotebookEntry[] = [
  {
    id: 'notebook-01',
    title: `Drive folder ${DRIVE_FOLDER}`,
    media: [
      { type: 'audio', url: driveUrl(PLACEHOLDER_AUDIO_ID) },
      { type: 'video', url: driveUrl(PLACEHOLDER_VIDEO_ID) },
    ],
  },
  {
    id: 'notebook-02',
    title: `Drive folder ${DRIVE_FOLDER} — second batch`,
    media: [],
  },
];
