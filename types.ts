
export interface BoundingBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface ComicPanel {
  id: string;
  box: BoundingBox;
  description?: string; // Auto-generated description for accessibility/context
}

export interface ComicPage {
  id: string;
  imageUrl: string;
  panels: ComicPanel[];
}

export enum AppMode {
  LIBRARY = 'LIBRARY',
  READING = 'READING',
  EDITING = 'EDITING',
}

export interface VeoGenerationState {
  isGenerating: boolean;
  videoUrl: string | null;
  error: string | null;
}

export interface LibraryItem {
  name: string;
  url: string;
  contentType: string;
  updated: string;
  size: number;
}

// Extend Window interface for AI Studio helpers
declare global {
  interface AIStudio {
    hasSelectedApiKey: () => Promise<boolean>;
    openSelectKey: () => Promise<void>;
  }
}
