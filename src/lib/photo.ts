/** The largest file the server takes. Cropping in the browser makes it far smaller than this. */
export const MAX_PHOTO_BYTES = 2_000_000;

/** Only members of the same household get an answer from here. */
export const photoAddress = (version: string) => `/api/photos/${version}`;
