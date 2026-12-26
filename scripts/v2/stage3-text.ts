// What the Stage 3 report states beside its results, fixed before the run
// (research/v2/PROTOCOL.md amendments A17, A23, A26, A28, A31 row 4, A33 (b),
// (c), (h), (j) and (k), A34 (b) and A36, its (j) included): each entry's echoes and caveats, A33
// (j)'s predictions, and the same-sign rule's effect. Text and numbers only; it
// imports nothing.

export type Prediction = {
  entry: number;
  /** A33 (j)'s cells at s = 0.8 and s = 0.5; BSS as a fraction. */
  holmPass: [number, number];
  bss: [number, number];
  netSharpe: [number, number];
};

/** A33 (j)'s table, every number as written there; entry 4 was removed at the owner's review (A34 (b)), so no result stands beside its row. */
export const PREDICTIONS = {
  basis: "[theory] A33 (j), written before Stage 3. The first of each pair assumes that 80% of the exploration effect survives on held-out data, the second 50%. The Holm odds are before the same-sign rule and without echoes, at five entries. A33 (j) says why these predictions lean optimistic.",
  entries: [
    { entry: 1, holmPass: [0.24, 0.07], bss: [0.0062, 0.0015], netSharpe: [0.49, 0.29] },
    { entry: 2, holmPass: [0.04, 0.02], bss: [0.0046, 0.0008], netSharpe: [0.22, 0.09] },
    { entry: 3, holmPass: [0.11, 0.03], bss: [0.0035, 0.0004], netSharpe: [0.37, 0.21] },
    { entry: 4, holmPass: [0.05, 0.02], bss: [0.0018, -0.0003], netSharpe: [0.31, 0.17] },
    { entry: 5, holmPass: [0.05, 0.02], bss: [0.0017, -0.0003], netSharpe: [0.34, 0.18] },
  ] as Prediction[],
  removed: { entry: 4, note: "entry 4 was removed at the owner's section 6 review (A34 (a)); no result stands beside its row" },
  /** At least one confirmed: at five entries (A33 (j)), and for the four that remain (A34 (b)). */
  atLeastOne: { five: [0.37, 0.14] as [number, number], four: [0.4, 0.15] as [number, number] },
  /** The combined book's net Sharpe: held out with three sleeves, and live. */
  combinedNetSharpe: { heldOut: [0.3, 0.6] as [number, number], live: [0.2, 0.4] as [number, number] },
  /** F's window from A26's recorded spans (A33 (a)). */
  entry2: { windowStart: "1984-02", firstForecast: "1994-07" },
};

export const SAME_SIGN_EFFECT =
  "The same-sign rule (A33 (c)). A BSS pass does not need the exploration sign, because the map refits b on held-out data. Without echoes, a null entry's held-out slope is equally likely to take either sign, so the rule removes about half of the false passes of the entries it applies to (1, 3 and 5) and none of entry 2's; under a complete null, expected false confirmations fell from 0.036 to 0.021 with the original five entries [theory]. It does almost nothing against false passes that echoes cause, which dominate when the correlation between an entry's exploration and held-out results is 0.3 or more: at 0.3, a null entry selected at an exploration z of 2.5 passes p' <= 0.05 with the same sign in 5.9% of cases and with the opposite sign in 0.09% [theory].";

/**
 * P9's close variants on the two sides of its holdout: held-out ids, then
 * explored ones. A17 names three and asks for any further case found; the rest
 * were found from the ids in holdout.json and what they stand for, not from any
 * return (A36 (j)). The test checks each id's side.
 */
export const P9_NEAR_VARIANTS: readonly (readonly [heldOut: string, explored: string])[] = [
  ["zerotrade1M", "zerotrade6M zerotrade12M"],
  ["cfp EP AM EntMult", "CF SP EBM"],
  ["BPEBM", "EBM"],
  ["IntanBM IntanCFP", "IntanEP IntanSP"],
  ["ReturnSkew3F", "ReturnSkew"],
  ["Coskewness", "CoskewACX"],
  ["Mom6m Mom6mJunk Mom12mOffSeason FirmAgeMom", "IntMom ResidualMomentum MomVol MomRev"],
  ["MomSeason MomSeasonShort", "MomSeason06YrPlus MomSeason11YrPlus MomSeason16YrPlus"],
  ["MomOffSeason MomOffSeason06YrPlus MomOffSeason16YrPlus", "MomOffSeason11YrPlus"],
  ["MRreversal STreversal", "LRreversal"],
  ["IndMom", "IndRetBig"],
  ["CustomerMomentum", "iomom_cust"],
  ["dCPVolSpread", "CPVolSpread dVolCall dVolPut"],
  ["PriceDelayRsq", "PriceDelaySlope PriceDelayTstat"],
  ["DolVol VolSD std_turn", "ShareVol VolMkt"],
  ["RIO_Disp RIO_Turnover", "RIO_MB RIO_Volatility"],
  ["ShortInterest", "IO_ShortInterest"],
  ["UpRecomm", "DownRecomm ChangeInRecommendation ConsRecomm"],
  ["EarningsSurprise NumEarnIncrease", "EarningsStreak EarningsConsistency"],
  ["Activism2", "Activism1"],
  ["DivInit", "DivOmit"],
  ["ShareIss1Y CompEquIss", "ShareIss5Y NetEquityFinance"],
  ["NetPayoutYield", "PayoutYield"],
  ["CompositeDebtIssuance DelFINL DelNetFin", "DebtIssuance NetDebtFinance"],
  ["DelEqu", "ChEQ"],
  ["AbnormalAccruals", "Accruals PctAcc PctTotAcc TotalAccruals"],
  ["NOA dNoa", "GrLTNOA"],
  ["InvGrowth hire", "Investment InvestPPEInv grcapx grcapx3y"],
  ["GrSaleToGrInv", "GrSaleToGrOverhead"],
  ["OrderBacklog", "OrderBacklogChg"],
  ["Leverage", "BookLeverage"],
  ["GP RoE", "CBOperProf OperProfRD roaq"],
  ["RD RDcap RDAbility", "SurpriseRD PatentsRD CitationsRD"],
];
const nearVariants = P9_NEAR_VARIANTS.map(([held, explored]) => `${held.split(" ").join(", ")} beside ${explored.split(" ").join(", ")}`).join("; ");

const P9_CAVEATS = [
  "P9's predictors were chosen and signed with hindsight (A17): Open Source Asset Pricing keeps predictors whose papers found them significant, and signs each portfolio so that its in-sample return is positive. Much of P9's history is the papers' own samples, so a momentum or trend signal partly picks up that selection. The publication-year variants, which blank each member's months before its paper's year, show how much is left after it.",
  "P9 and P7 overlap (A17): P9 leaves out P7's six characteristics, but many other predictors are correlated with them (Mom6m with Mom12m, EP with BM).",
  `Near-variants of one predictor, or close relatives, fall on both sides of P9's holdout (A17), so a held-out member is not always independent of the explored ones. Held-out beside explored: ${nearVariants}. The list was made from the predictors' ids, not from their returns, and is not complete.`,
  "P9's portfolios hold the stocks of P2's industries and move with P7's US factors; P7 and about half of P2 were explored from 1964. Several have analogues in other markets among P11's and P12's explored country factors (held-out GP, RoE and OScore for quality; EP, AM and cfp for value; Mom6m and High52 for momentum) (A26, A33 (k)).",
  "P2's and P7's own months before 1964 are reserved for a v3 protocol. This run reads P9's months before 1964, which echo them, so v3 must list that (A33 (k)).",
  "P9's portfolio returns are before the cost of rebalancing each portfolio (A17). The 10 bp cost applies only to the tilt between portfolios, so its net Sharpe overstates what could be earned.",
];

const NULL_PASS_A23 = "In A23's model a null entry selected at an exploration z of about 3 passes the doubled p in about 15% of cases, not 5% [theory].";
const NULL_PASS_A28 = "In a Gaussian model where a null entry's exploration and held-out results correlate at 0.3, 0.5 or 0.7, one selected at a family level of 0.05 passes the doubled p at Holm's most lenient step in about 9%, 17% or 31% of cases (A28) [theory].";

const CONTEMPORANEOUS = "The held-out members share exploration's months (A23), so common shocks and the counterparts named here can carry an exploration result into the held-out one. A null entry chosen on exploration data is then more likely than its nominal rate to pass; the doubled p reduces this and does not remove it.";

/** Each entry's echoes and caveats, by its A33 number. */
export const CAVEATS: Readonly<Record<number, readonly string[]>> = {
  1: [CONTEMPORANEOUS, NULL_PASS_A23, ...P9_CAVEATS],
  2: [
    CONTEMPORANEOUS,
    NULL_PASS_A28,
    "Tradability (A26): capital controls, limits on foreign investors and dual markets restricted what a foreign investor could earn in several members' bonds, so part of the book's return may not have been earnable.",
    "The Deutsche Mark bloc (A26): before 1999 the bonds and rates of held-out AT, BE and DK moved closely with Germany's, which was explored.",
    "Euro convergence, 1995 to 1998 (A26): explored FR, NL, PT and GR bonds converged with held-out IT, ES, BE, AT, FI and IE.",
    "Global rate shocks move held-out and explored bonds together (A26).",
    "Short rates of held-out currencies (A26): explored DE's and JP's short rates are the local legs of the carry inputs of P3's held-out EUR (the DEM before 1999) and JPY.",
    "Across asset classes (A26): held-out IT's and FI's bonds sit beside italy and finland, explored in P1, P11 and P12; explored NL, CH, DE and GB bonds sit beside nethrlnd, swtzrlnd, germany and uk, held out there.",
    "The euro-area aggregates (A26): the 3-month rate that P3 and P4 compared with Germany's averages held-out members' rates before 1999, and the 10-year average that was parsed and not used includes held-out AT, BE, ES, FI, IE, IT and LU.",
    "Six of P13's 20 explored members are P4's, whose carry result was seen before F was declared, so F's exploration p is not independent of it (A26, A29).",
    "Eligible-month counts of P10 printed in exploration covered the currencies of held-out AT, BE, CL, CO, ES, HU, IL, IN, IS and IT (A26).",
    "The v2 cache's OECD file holds 3-month and 10-year averages of held-out SE and DK, which were parsed on every P3 and P4 build and not used (A26).",
    "This run reads the bonds and 3-month rates of 12 economies whose currencies are held out in P10 (ATS, BEF, CLP, COP, ESP, HUF, ILS, INR, ISK, ITL) or P3 (DKK, SEK) (A33 (k)). DK's and SE's 3-month rates enter P3's DKK and SEK returns, so a v3 protocol must treat those two as touched.",
    "The backtest reads the final values of one vintage of monthly averages, so its timing and values are approximate (A25, A27).",
  ],
  3: [
    CONTEMPORANEOUS,
    NULL_PASS_A23,
    "P8 and P6 overlap (A17): held-out commodities entered P6 groups that were explored, entirely for energy (coal, crude oil and natural gas are all held out) and in part for the others (precious metals through silver).",
    "P2's explored Oil industry moves with held-out crude oil and natural gas (A17).",
    "v1 reads and publishes statistics of the Century workbook's Commodities Market column at every date; its constituents include P8's held-out commodities (A31 row 4).",
    "Close pairs across P8's holdout, found from the member lists while this code was written (A17 asks for any further case): held-out triple superphosphate (phosphate) is made from explored phosphate rock, whose rise in 2007-09 is the largest month of this entry's exploration book; held-out coconut oil sits beside explored palm oil, held-out wheat and rice beside explored maize, held-out nickel beside explored base metals, held-out silver beside explored gold and platinum, and held-out natural gas is the main input of explored urea.",
    "P8's prices are monthly averages, not prices at which a trade could be made (A1, A17).",
  ],
  5: [
    "The set that decides is every P9 member before 1964-01, the window section 3 set aside for confirming family B. No exploration run read those months, so they are not contemporaneous with it.",
    "The broad set's held-out members share exploration's months and its near-duplicate portfolios. It is reported only, beside the share of null entries that would pass on it.",
    "Some of P9's papers used samples that include months before 1964 (A17), so hindsight in choosing and signing the predictors can reach the deciding set too.",
    ...P9_CAVEATS,
  ],
};

export const STAGE3_STATUS = "confirmatory run of the frozen short list, once, published whatever it says";
