import { assert } from "../../helpers/assert.ts";
import { just, root } from "../../helpers/template.ts";

Deno.test("the engine image accepts good settings and names a bad one, without starting", async () => {
  const env = (key: string) => Deno.env.get(key) ?? "";
  const image = `localhost/${env("GWA_IMAGE_PREFIX")}-engine:${env("GWA_IMAGE_TAG")}`;
  const good = await Deno.readTextFile(env("GWA_CONFIG"));
  const file = `${root}/.state/check-${crypto.randomUUID()}.toml`;
  const accepts = async (settings: string) => {
    await Deno.writeTextFile(file, settings);
    return await just(`${root}/..`, ["_accepts", image, file]);
  };
  try {
    const accepted = await accepts(good);
    assert(accepted.success, accepted.stderr);
    for (
      const [from, to, message] of [
        [/^log_format = .*/m, 'log_format = "JSON"', "unknown log format"],
        [/^provider = .*/m, 'provider = "mail"', "unknown notify provider"],
        [/^capacity = .*/m, "capcity = 1", "capcity"],
      ] as const
    ) {
      assert(from.test(good), String(from));
      const refused = await accepts(good.replace(from, to));
      assert(!refused.success && refused.stderr.includes(message), refused.stderr);
    }
  } finally {
    await Deno.remove(file);
  }
});
