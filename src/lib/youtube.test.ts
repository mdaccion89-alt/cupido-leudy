import { describe, expect, it } from "vitest";
import {
  getYouTubeEmbedUrl,
  getYouTubeId,
  getYouTubeShortUrl,
  getYouTubeThumbnailUrl,
} from "./youtube";

const ID = "dQw4w9WgXcQ";

describe("youtube links", () => {
  it("detects shorts, watch and youtu.be links", () => {
    expect(getYouTubeId(`https://www.youtube.com/shorts/${ID}`)).toBe(ID);
    expect(getYouTubeId(`https://youtube.com/shorts/${ID}?feature=share`)).toBe(ID);
    expect(getYouTubeId(`https://www.youtube.com/watch?v=${ID}&t=12`)).toBe(ID);
    expect(getYouTubeId(`https://youtu.be/${ID}`)).toBe(ID);
    expect(getYouTubeId(`youtu.be/${ID}`)).toBe(ID);
  });

  it("rejects invalid and unrelated links", () => {
    expect(getYouTubeId("")).toBeNull();
    expect(getYouTubeId("https://www.youtube.com/shorts/too-short")).toBeNull();
    expect(getYouTubeId("https://example.com/shorts/" + ID)).toBeNull();
    expect(getYouTubeId("https://www.youtube.com/watch?v=abc")).toBeNull();
  });

  it("builds the native embed url", () => {
    expect(getYouTubeEmbedUrl(`https://www.youtube.com/shorts/${ID}`)).toBe(
      `https://www.youtube.com/embed/${ID}?playsinline=1&rel=0&loop=1&playlist=${ID}&modestbranding=1`,
    );
    expect(getYouTubeEmbedUrl("https://example.com")).toBeNull();
  });

  it("normalizes shorts links and thumbnails", () => {
    expect(getYouTubeShortUrl(`https://youtu.be/${ID}`)).toBe(
      `https://www.youtube.com/shorts/${ID}`,
    );
    expect(getYouTubeThumbnailUrl(`https://www.youtube.com/watch?v=${ID}`)).toBe(
      `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
    );
  });
});
