// What the decks use of Reveal. All of it is at https://revealjs.com/api/

export default class Reveal {
  constructor(config: object);
  initialize(): Promise<void>;
  isSpeakerNotes(): boolean;
  isPrintView(): boolean;
  isOverview(): boolean;
  toggleOverview(on: boolean): void;
  getCurrentSlide(): HTMLElement;
  getSlidesElement(): HTMLElement;
  getIndices(): { h: number; v: number };
  getTotalSlides(): number;
  getScale(): number;
  addKeyBinding(key: { keyCode: number; key: string; description: string }, act: () => void): void;
  registerKeyboardShortcut(key: string, what: string): void;
  on(event: string, act: () => void): void;
}
