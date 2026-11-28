import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { repositoryRoot } from "../../../../scripts/e2e/boot.mjs";

// Tests that launch a bundled app need their scratch directory inside the
// repository: the bundle imports workspace packages by name, and Node
// resolves those by walking up from the importing file. A directory under
// the system temp folder would resolve nothing.
//
// Scattering one directory per test across the app folder left 123 of them
// behind after an interrupted run, so they all go under a single parent
// that is ignored by Git and can be emptied in one command.
const parent = join(repositoryRoot(), "apps/desktop/.test-tmp");

export async function testTempRoot() {
  await mkdir(parent, { recursive: true });
  return parent;
}
