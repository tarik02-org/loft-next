export const UPDATE_MODES = [
  ["off", "Off"],
  ["tell", "Notify me"],
  ["itself", "Install automatically"],
] as const;

export const Progress = ({ part }: { readonly part: number }) => (
  <span
    role="progressbar"
    aria-valuenow={Math.round(part * 100)}
    className="flex h-7 w-24 items-center"
    // The bar alone says nothing to who cannot see it.
    aria-label="Progress"
  >
    <span className="block h-1 w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full bg-primary transition-[width] duration-1000" style={{ width: `${part * 100}%` }} />
    </span>
  </span>
);
