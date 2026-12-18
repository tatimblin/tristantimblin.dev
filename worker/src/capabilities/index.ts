// Every capability the uploaded Tristan has, in the order the opening and the
// system prompt name them. Adding one is a file in
// this folder and a line here. set_theme and configure_prompt, last, change
// the session's view rather than telling a topic (their `effect`).

import { defineRegistry } from "../core/capability";
import { lifting } from "./lifting";
import { bikeRides } from "./rides";
import { codeCap } from "./code";
import { cursiveCap } from "./cursive";
import { movies } from "./movies";
import { musicMomentsCap, musicStatsCap, musicWrappedCap } from "./music-history";
import { nowPlaying } from "./now-playing";
import { posts } from "./posts";
import { profile } from "./profile";
import { configurePrompt } from "./prompt";
import { quote } from "./quote";
import { readersCap } from "./readers";
import { setTheme } from "./theme";
import { softball } from "./softball";
import { writing } from "./writing";

export const REGISTRY = defineRegistry([bikeRides, nowPlaying, musicWrappedCap, musicStatsCap, musicMomentsCap, profile, lifting, codeCap, movies, softball, posts, writing, quote, readersCap, cursiveCap, setTheme, configurePrompt]);
