/** A filter kept out of the way on phones: a dropdown when there is room, else in the panel. */
export type SecondaryFilter = {
  id: string;
  label: string;
  value: string;
  /** The value that narrows nothing; resetting goes back to it. */
  defaultValue: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
};
