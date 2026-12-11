export type Language = 'en' | 'es';
export type NumberPosition =
  | 'top-left' | 'top-center' | 'top-right'
  | 'center'
  | 'bottom-left' | 'bottom-center' | 'bottom-right';

/** A pre-configured look for the calendar. Stored as JSON in /formats. */
export interface CalendarFormat {
  id: string;
  name: string;
  description: string;
  language: Language;
  /** 0 = Sunday first, 1 = Monday first */
  weekStart: 0 | 1;
  font: {
    /** CSS font-family for all text, with fallbacks. */
    family: string;
    /** Bundled font files, relative to /fonts. Optional: system fonts work too. */
    files?: { file: string; weight: string; style?: 'normal' | 'italic' }[];
  };
  /** All sizes in points. */
  fontSizesPt: { cover: number; title: number; year: number; weekday: number; dayNumber: number; holiday: number };
  grid: {
    /** Height of the month/year header, inches. */
    titleHeightIn: number;
    /** Height of the weekday names row, inches. */
    weekdayRowHeightIn: number;
    /** Height of each week row in inches, or "fill" to share the remaining page height. */
    rowHeightIn: number | 'fill';
    /** Seven relative column widths, in displayed order. */
    columnWidths: number[];
    /** "auto" = only the weeks the month needs; 6 = always six rows. */
    rows: 'auto' | 6;
    lineWidthPt: number;
  };
  dayNumberPosition: NumberPosition;
  colors: { ink: string; line: string; muted: string; weekend: string; holiday: string; obligation: string };
  /** Holiday sets switched on by default for new calendars. */
  defaultHolidays: string[];
}

export type ImageFit = 'contain' | 'width' | 'height';

export interface ImageRef {
  /** File name inside the calendar's images folder, e.g. "3.jpg". */
  file: string;
  width: number;
  height: number;
  originalName: string;
  uploadedAt: string;
  /** How the picture is sized on its page: whole picture, match page width, or match page height. */
  fit: ImageFit;
  /** Which part is shown when the picture is cropped: 0 = left/top edge, 1 = right/bottom edge. */
  panX: number;
  panY: number;
}

export type MarginMode = 'standard' | 'none';

export interface Calendar {
  id: string;
  name: string;
  year: number;
  formatId: string;
  holidays: string[];
  margin: MarginMode;
  /** Keys "1".."12". */
  images: Record<string, ImageRef | null>;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarSummary {
  id: string;
  name: string;
  year: number;
  formatId: string;
  imageCount: number;
  updatedAt: string;
}

export type HolidayKind = 'federal' | 'obligation';
export interface Holiday {
  /** YYYY-MM-DD */
  date: string;
  name: string;
  kind: HolidayKind;
}
