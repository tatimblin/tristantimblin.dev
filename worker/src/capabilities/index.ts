// Every capability the uploaded Tristan has, in the order the opening names
// them and the system prompt gives their routes. Adding one is a file in
// this folder and a line here. set_theme, last, changes the session's view
// rather than telling a topic (its `effect`).

import { defineRegistry } from "../core/capability";
import { activity } from "./activity";
import { bikeRides } from "./rides";
import { movies } from "./movies";
import { nowPlaying } from "./now-playing";
import { posts } from "./posts";
import { profile } from "./profile";
import { quote } from "./quote";
import { setTheme } from "./theme";
import { writing } from "./writing";

export const REGISTRY = defineRegistry([bikeRides, nowPlaying, profile, activity, movies, posts, writing, quote, setTheme]);
