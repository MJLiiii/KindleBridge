// Write build/updates.json, which tells installed copies about this version.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("..", import.meta.url);
const { version, homepage_url, applications: { zotero } } = JSON.parse(readFileSync(new URL("addon/manifest.json", root)));
const name = `kindlebridge-${version}.xpi`;
const hash = createHash("sha256").update(readFileSync(new URL(`build/${name}`, root))).digest("hex");

writeFileSync(new URL("build/updates.json", root), JSON.stringify({
	addons: {
		[zotero.id]: {
			updates: [{
				version,
				update_link: `${homepage_url}/releases/download/v${version}/${name}`,
				update_hash: `sha256:${hash}`,
				applications: { zotero: { strict_min_version: zotero.strict_min_version, strict_max_version: zotero.strict_max_version } }
			}]
		}
	}
}, null, 2) + "\n");
