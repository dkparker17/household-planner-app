export const COLOR_SCHEMES = ["warm", "pink"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

export const BRIGHTNESSES = ["light", "dark", "device"] as const;
export type Brightness = (typeof BRIGHTNESSES)[number];

/** The color scheme belongs to the account, the brightness to the device. */
export type Appearance = { colorScheme: ColorScheme; brightness: Brightness };

export const isColorScheme = (value: unknown): value is ColorScheme => COLOR_SCHEMES.some((known) => known === value);
export const isBrightness = (value: unknown): value is Brightness => BRIGHTNESSES.some((known) => known === value);
