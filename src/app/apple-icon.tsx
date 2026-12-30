import { markImage } from "./mark";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function Icon() {
  return markImage(size, { full: true }); // An iPhone rounds the corners itself, and paints see-through ones black.
}
