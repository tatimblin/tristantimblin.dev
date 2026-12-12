// Every capability the uploaded Tristan has, in the order the opening names
// them. Adding one is a file in this folder and a line here.

import { defineRegistry } from "../core/capability";
import { bikeRides } from "./bike-rides";
import { nowPlaying } from "./now-playing";
import { posts } from "./posts";
import { profile } from "./profile";

export const REGISTRY = defineRegistry([bikeRides, nowPlaying, profile, posts]);
