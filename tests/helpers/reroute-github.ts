/**
 * Sends requests for the GitHub API to a stand-in server. Production code has no setting
 * for another address, so tests load this file: in process, or with `node --import`.
 */
const API = "https://api.github.com";
const realFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const target = process.env["FABER_TEST_GITHUB_URL"];
  return realFetch(target !== undefined && typeof input === "string" && input.startsWith(`${API}/`) ? target + input.slice(API.length) : input, init);
};

export {};
