import { startVisible } from "@ba-lab/local-runtime";
import { signedInExperience } from "./experience.ts";

await startVisible(signedInExperience, import.meta.url);
