import type { FixtureSet, Route } from "./model.ts";

/** The header asks two services for notices on every page. Here there are none. */
export const notices = (): readonly Route[] => {
  const service = "https://rest.arbeitsagentur.de/cmsportal/cmsportal-api/pc";
  return [
    { method: "GET", url: `${service}/kundenhinweis`, answer: { status: 200, body: { text: "", fromDate: null, toDate: null } } },
    { method: "GET", url: `${service}/wartungshinweis`, answer: { status: 200, body: { fromDate: "", state: "", text: "", toDate: "" } } },
  ];
};

export const publicFixtures: FixtureSet = {
  "public-default": () => ({ name: "public-default", condition: "Signed-out visitor without stored state", seed: null, routes: notices() }),
};
