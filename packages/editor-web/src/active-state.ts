// What the formatting toolbar lights up for the caret/selection. Its own file,
// free of Milkdown, so the app can import it with the bridge types.

export interface ActiveState {
  strong: boolean;
  emphasis: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
  heading: number | null;
  paragraph: boolean;
  bulletList: boolean;
  orderedList: boolean;
  task: boolean;
  blockquote: boolean;
  codeBlock: boolean;
  highlight: string | null;
}

export const EMPTY_ACTIVE: ActiveState = {
  strong: false, emphasis: false, strike: false, code: false, link: false,
  heading: null, paragraph: false, bulletList: false, orderedList: false,
  task: false, blockquote: false, codeBlock: false, highlight: null,
};
