import { startVisible } from "@ba-lab/local-runtime";
import { publicExperience } from "./experience.ts";

await startVisible(publicExperience, import.meta.url);
