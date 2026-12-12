import { randomInt } from "node:crypto";

// Short, everyday words that are easy to read out on the phone and type on a phone keyboard.
// No look-alike letters problem: all lowercase, no l/1 or O/0 mix-ups in the digits part.
export const WORDS = [
  "maize", "camel", "river", "sun", "star", "lake", "goat", "cow", "rain", "hill",
  "farm", "seed", "corn", "bean", "milk", "egg", "hen", "duck", "fish", "tree",
  "leaf", "rock", "sand", "wind", "moon", "road", "gate", "door", "boat", "ship",
  "lion", "bird", "bee", "honey", "salt", "rice", "lime", "mango", "tea", "coffee",
  "blue", "green", "gold", "red", "pink", "black", "white", "brown", "grey", "silver",
  "north", "south", "east", "west", "bread", "cake", "sugar", "plum", "pear", "apple",
  "horse", "sheep", "zebra", "tiger", "eagle", "hawk", "dove", "crow", "owl", "frog",
  "cloud", "storm", "snow", "fire", "ocean", "coast", "port", "bay", "field", "barn",
];

/**
 * A temporary password the owner can read out or send: two words and two digits, e.g. "maize-river-47".
 * About 640,000 combinations; with the login limit of 8 tries per 15 minutes per phone that is safe
 * for the short time until the person picks their own password under My account.
 */
export function tempPassword(rand: (max: number) => number = randomInt): string {
  const a = WORDS[rand(WORDS.length)];
  let b = WORDS[rand(WORDS.length)];
  while (b === a) b = WORDS[rand(WORDS.length)];
  const n = String(10 + rand(90));
  return `${a}-${b}-${n}`;
}
