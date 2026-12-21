import { Coins } from "@item/physical/coins.ts";

const fiveGP = new Coins({ gp: 5 });
const fiveCredits = new Coins({ credits: 5 });
const everyDenomination = new Coins({ pp: 1, gp: 2, sp: 3, cp: 4 });

describe("Coins construction", () => {
    test("single denomination", () => {
        expect(fiveGP.gp).toBe(5);
        expect(fiveGP.copperValue).toBe(500);
    });
    test("multiple denominations", () => {
        expect(everyDenomination.copperValue).toBe(1234);
    });
    test("starfinder in pathfinder", () => {
        expect(fiveCredits.credits).toBe(5);
    });
    test("from number", () => {
        expect(new Coins(5)).toStrictEqual(new Coins({ cp: 5 }));
    });
    test("from string", () => {
        expect(Coins.fromString("5 upb")).toStrictEqual(new Coins({ sp: 5 }));
    });
});

describe("Coins serialization", () => {
    test("default arguments", () => {
        expect(fiveGP.toString()).toBe("5 PF2E.CurrencyAbbreviations.gp");
        expect(fiveCredits.toString()).toBe("5 PF2E.CurrencyAbbreviations.sp");
        expect(everyDenomination.toString()).toBe(
            [
                "12 PF2E.CurrencyAbbreviations.gp",
                "3 PF2E.CurrencyAbbreviations.sp",
                "4 PF2E.CurrencyAbbreviations.cp",
            ].join(", "),
        );
    });

    test("raw numbers", () => {
        expect(fiveGP.toString({ unit: "raw" })).toBe("5 PF2E.CurrencyAbbreviations.gp");
        expect(fiveCredits.toString({ unit: "raw" })).toBe("5 PF2E.CurrencyAbbreviations.credits");
        expect(everyDenomination.toString({ unit: "raw" })).toBe(
            [
                "1 PF2E.CurrencyAbbreviations.pp",
                "2 PF2E.CurrencyAbbreviations.gp",
                "3 PF2E.CurrencyAbbreviations.sp",
                "4 PF2E.CurrencyAbbreviations.cp",
            ].join(", "),
        );
    });

    test("credits", () => {
        expect(fiveGP.toString({ unit: "credits" })).toBe("50 PF2E.CurrencyAbbreviations.credits");
        expect(fiveCredits.toString({ unit: "credits" })).toBe("5 PF2E.CurrencyAbbreviations.credits");
        expect(everyDenomination.toString({ unit: "credits" })).toBe("124 PF2E.CurrencyAbbreviations.credits");
    });
});
