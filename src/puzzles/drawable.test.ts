import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { descriptionIsDrawable, nameIsDrawable } from "./drawable.js";

describe("nameIsDrawable", () => {
    const passes = ["Portal 2", "Pokémon-like Ünïcödé Ελληνικά Кириллица", "Space ★ Racer ♥", "Tiếng Việt: Đường", "1000 ①→✓™"];
    const fails = ["選んで！打って！！クイズ4択タイピング", "ＦＵＬＬＷＩＤＴＨ", "Cool Game 🎮", "Love ♥️", "Flag 🇺🇸", "Hello 世界", "ﾊﾛｰ"];

    for (const name of passes) it(`passes ${JSON.stringify(name)}`, () => assert.equal(nameIsDrawable(name), true));
    for (const name of fails) it(`fails ${JSON.stringify(name)}`, () => assert.equal(nameIsDrawable(name), false));
});

describe("descriptionIsDrawable", () => {
    it("passes an English description with one quoted Japanese word", () => {
        assert.equal(
            descriptionIsDrawable(
                'A cozy cooking game inspired by the Japanese tradition of "弁当", where you pack lunches for ' +
                    "travelers, run a small shop and slowly expand it into a famous restaurant.",
            ),
            true,
        );
    });
    it("fails a Japanese description", () => {
        assert.equal(descriptionIsDrawable("選択肢から正しい答えを選んで、素早くタイピングするクイズゲームです。"), false);
    });
    it("fails a mostly English description with too much Japanese", () => {
        assert.equal(descriptionIsDrawable("A quiz game: 選んで打ってクイズ択タイピング"), false);
    });
    it("passes an empty description and one without letters", () => {
        assert.equal(descriptionIsDrawable(""), true);
        assert.equal(descriptionIsDrawable("★ 2026 ★"), true);
    });
});
