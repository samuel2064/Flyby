/**
 * Deploy-era checkpoint naming helpers shared by the compat layer and the
 * TIR-339 data migration.
 *
 * Deploy rows name the generic line "Main" (prod CVG/IAD say "Main
 * Checkpoint"); the seed catalog names it "Main" (code CHK-MAIN). Slugging
 * both sides after stripping a trailing " Checkpoint" lets the two catalogs
 * resolve against each other without renaming rows.
 */

// "Terminal 4 Security" -> "terminal-4-security" (deploy slug convention).
export function deploySlugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Slug candidates for a checkpoint name, most specific first. The trailing
// " Checkpoint" variant is dropped so deploy's "Main Checkpoint" and the
// seed's "Main" resolve to the same slug.
export function deployNameCandidates(name: string): string[] {
  const trimmed = name.trim();
  const stripped = trimmed.replace(/\s+checkpoint$/i, "").trim();
  const slugs = [deploySlugify(trimmed)];
  if (stripped !== trimmed && stripped !== "") slugs.push(deploySlugify(stripped));
  return slugs;
}
