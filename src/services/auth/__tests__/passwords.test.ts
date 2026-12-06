// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPasswordHash } from "../passwords";

describe("password hashing", () => {
  it("verifies a PHC fixture produced by the native origin implementation", async () => {
    const hash = "$argon2id$v=19$m=19456,t=2,p=1$MDEyMzQ1Njc4OWFiY2RlZg$+9hRGezRQofSG5IlZ2GidbG5fPjTul9JkaeyW8bAjr4";
    await expect(verifyPasswordHash(hash, "migration-fixture")).resolves.toBe(true);
  });

  it("continues to reject unsupported stored formats", async () => {
    await expect(verifyPasswordHash("$2a$04$KJeAmHE8C8TSDyTol6G2CutYFCKq46WVrK5rP/IuPH22OB7hs./Xe", "migration-fixture")).resolves.toBe(false);
  });

  it("uses salted Argon2id hashes and verifies without storing plaintext", async () => {
    const first = await hashPassword("correct-horse-battery-staple");
    const second = await hashPassword("correct-horse-battery-staple");
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
    await expect(verifyPasswordHash(first, "correct-horse-battery-staple")).resolves.toBe(true);
    await expect(verifyPasswordHash(first, "wrong-password")).resolves.toBe(false);
  });
});
