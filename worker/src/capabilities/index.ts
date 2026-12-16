// Every capability the uploaded Tristan has, in the order the opening names
// them and the system prompt gives their routes. Adding one is a file in
// this folder and a line here. set_theme and configure_prompt, last, change
// the session's view rather than telling a topic (their `effect`).

import { defineRegistry } from "../core/capability";
import { activity } from "./activity";
import { lifting } from "./lifting";
import { bikeRides } from "./rides";
import { movies } from "./movies";
import { musicMomentsCap, musicStatsCap, musicWrappedCap } from "./music-history";
import { nowPlaying } from "./now-playing";
import { posts } from "./posts";
import { profile } from "./profile";
import { configurePrompt } from "./prompt";
import { quote } from "./quote";
import { setTheme } from "./theme";
import { writing } from "./writing";

export const REGISTRY = defineRegistry([bikeRides, nowPlaying, musicWrappedCap, musicStatsCap, musicMomentsCap, profile, activity, lifting, movies, posts, writing, quote, setTheme, configurePrompt]);
