import { describe, expect, test } from "bun:test";
import { asGenre, genreBucket, posterUrl, tmdbPosterUrl, titleKey, titleMatch } from "./amc-rules";

describe("genreBucket", () => {
	test("IMDb's genres, by priority", () => {
		expect(genreBucket(["Adventure", "Animation", "Comedy"])).toBe("Animation");
		expect(genreBucket(["Biography", "Drama", "Music"])).toBe("Biopic");
		expect(genreBucket(["Action", "Adventure", "Sci-Fi"])).toBe("Sci-Fi");
		expect(genreBucket(["Action", "Crime", "Thriller"])).toBe("Action");
		expect(genreBucket(["Crime", "Music", "Mystery"])).toBe("Thriller");
		expect(genreBucket(["Comedy", "Drama", "Romance"])).toBe("Comedy");
		expect(genreBucket(["Drama", "Western"])).toBe("Drama");
	});

	test("Wikidata's labels, instance-of included", () => {
		expect(genreBucket(["animated film", "comedy drama", "coming-of-age film"])).toBe("Animation");
		expect(genreBucket(["action film", "anime film", "thriller film"])).toBe("Animation");
		expect(genreBucket(["biographical film", "drama film"])).toBe("Biopic");
		expect(genreBucket(["action film", "science fiction film"])).toBe("Sci-Fi");
		expect(genreBucket(["space Western"])).toBe("Sci-Fi");
		expect(genreBucket(["psychological thriller film", "horror film"])).toBe("Thriller");
		expect(genreBucket(["romantic comedy film", "drama film"])).toBe("Comedy");
		expect(genreBucket(["crime film", "drama film"])).toBe("Thriller");
	});

	test("musicals, family films and nothing at all are Other", () => {
		expect(genreBucket(["Fantasy", "Musical", "Romance"])).toBe("Other");
		expect(genreBucket(["family film", "fantasy film"])).toBe("Other");
		expect(genreBucket([])).toBe("Other");
	});

	test("asGenre reads a hand edit's case, and an old bucket as Other", () => {
		expect(asGenre("sci-fi")).toBe("Sci-Fi");
		expect(asGenre("Musical")).toBe("Other");
		expect(asGenre(undefined)).toBe("Other");
	});
});

describe("posterUrl", () => {
	const bare = "https://amc-theatres-res.cloudinary.com/v1699911805/amc-cdn/production/2/movies/74100/74138/PosterDynamic/160412.jpg";
	const want =
		"https://amc-theatres-res.cloudinary.com/image/upload/c_fill,ar_2:3,w_240/v1699911805/amc-cdn/production/2/movies/74100/74138/PosterDynamic/160412.jpg";

	test("AMC's Cloudinary, cropped to an exact 2:3", () => {
		expect(posterUrl(bare)).toBe(want);
		expect(posterUrl(bare, 600)).toBe(want.replace("w_240", "w_600"));
	});

	test("an image/upload URL, with or without a transform, gets ours", () => {
		const up = bare.replace(".com/", ".com/image/upload/");
		expect(posterUrl(up)).toBe(want);
		expect(posterUrl(up.replace("upload/", "upload/c_fill,ar_2:3,w_600/"))).toBe(want);
	});

	test("another host is left alone; none is null", () => {
		expect(posterUrl("https://upload.wikimedia.org/x.jpg")).toBe("https://upload.wikimedia.org/x.jpg");
		expect(posterUrl(null)).toBeNull();
	});
});

describe("tmdbPosterUrl", () => {
	test("TMDB's CDN at a size; anything but a path is refused", () => {
		expect(tmdbPosterUrl("/x.jpg", "w342")).toBe("https://image.tmdb.org/t/p/w342/x.jpg");
		expect(tmdbPosterUrl("https://evil.example/x.jpg")).toBeNull();
	});
});

describe("titleKey and titleMatch: a title as asked for", () => {
	test("case, punctuation, a leading The and a trailing year aside", () => {
		for (const asked of ["the batman", "The Batman (2022)", "BATMAN", "batman 2022"]) expect(titleKey(asked)).toBe("batman");
		// A title that is only "The", or only a year, keeps it.
		expect(titleKey("The")).toBe("the");
		expect(titleKey("1917")).toBe("1917");
		expect(titleKey("!!")).toBe("");
	});
	test("exact, else the film's whole words in a row", () => {
		expect(titleMatch(titleKey("dune"), "Dune")).toBe("exact");
		expect(titleMatch(titleKey("dune"), "Dune: Part Two")).toBe("part");
		expect(titleMatch(titleKey("the matrix"), "The Matrix - 25th Anniversary - DOLBY Exclusive")).toBe("part");
		expect(titleMatch(titleKey("her"), "The Boy and the Heron")).toBeNull();
		expect(titleMatch("", "Dune")).toBeNull();
	});
});
