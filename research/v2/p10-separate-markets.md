# P10 separate exchange markets (amendment A19 (d))

The research record behind `P10_SEPARATE_MARKET` in `lib/v2/panels/emfx.ts`. Compiled on 2026-12-22, before any P10 return was read, from published documentation only. Three researchers each took nine economies; an adversarial verifier per group checked every claimed period against its sources, corrected month bounds and searched for missed episodes. Nobody opened exchange-rate, interest-rate or return data. The rule they applied is A19 (d) in `research/v2/PROTOCOL.md`. Each economy was researched within its span: the months its P10 series covers, from 1972-01. The final periods below are the verifiers' output, unedited. Quotations are short extracts from the cited publications, for attribution.

| Economy | Currency | Holdout | Span researched | Separate-market months | Verifier's confidence |
|---|---|---|---|---|---|
| AT | ATS | held out | 1972-01 to 1998-12 | none | high |
| BE | BEF | held out | 1972-01 to 1998-12 | 1972-01 to 1990-03 | high |
| ES | ESP | held out | 1972-01 to 1998-12 | none | medium |
| FR | FRF | exploration | 1972-01 to 1998-12 | 1972-01 to 1974-03 | high |
| GR | GRD | exploration | 1972-01 to 2000-12 | none | medium |
| IT | ITL | held out | 1972-01 to 1998-12 | 1973-01 to 1974-03 | high |
| NL | NLG | exploration | 1972-01 to 1998-12 | 1972-01 to 1974-01 | medium |
| PT | PTE | exploration | 1972-01 to 1998-12 | none | medium |
| IS | ISK | held out | 1998-04 to 2026-11 | 2008-10 to 2019-03 | medium |
| BR | BRL | held out | 1986-07 to 2026-11 | 1989-01 to 1999-01 | medium |
| CL | CLP | held out | 1997-03 to 2026-11 | none | medium |
| CO | COP | held out | 1995-05 to 2026-11 | none | high |
| MX | MXN | exploration | 1998-12 to 2026-11 | none | high |
| PE | PEN | held out | 2003-10 to 2026-11 | none | high |
| ZA | ZAR | exploration | 1981-01 to 2026-11 | 1981-01 to 1983-02; 1985-09 to 1995-03 | high |
| IL | ILS | held out | 1993-08 to 2026-11 | none | high |
| TR | TRY | exploration | 2002-03 to 2026-11 | none | high |
| HU | HUF | held out | 1987-02 to 2026-11 | none | medium |
| CZ | CZK | exploration | 1996-01 to 2026-11 | none | high |
| PL | PLN | exploration | 1993-02 to 2026-11 | none | medium |
| RO | RON | exploration | 2003-02 to 2026-11 | none | high |
| IN | INR | held out | 1972-01 to 2026-10 | 1992-03 to 1993-02 | high |
| ID | IDR | exploration | 2005-08 to 2026-11 | none | high |
| KR | KRW | exploration | 1999-06 to 2026-11 | none | high |
| MY | MYR | exploration | 1995-12 to 2026-11 | none | medium |
| PH | PHP | held out | 1986-02 to 2026-11 | none | high |
| TH | THB | exploration | 2000-06 to 2026-11 | 2006-12 to 2008-03 | medium |


## AT (ATS Austrian schilling)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree there is no dual-market month in 1972-01..1998-12. The 2021 Ilzetzki-Reinhart-Rogoff (IRR) chronology tags Austria 'Dual market' only for Oct 1950 - May 4, 1953. For the span it gives only 'De facto moving peg' and 'De facto peg' to the DM (https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf).
- Checked whether the November 1972 limits were a closed securities circuit like the Dutch O-guilder. They were not: BIS Annual Report 1973 says only 'At the end of November 1972 limits were placed both on non-resident purchases of Austrian securities and real estate and on residents' freedom to borrow abroad' (https://www.bis.org/publications/annual-report-1973.pdf). BIS Annual Report 1974 says these were 'Also extended until the end of June 1974'. No separate market or rate is described. These were quantitative controls, which the rule excludes.
- The 40%/75% gentleman's-agreement deposits on banks' increases in schilling liabilities to non-residents (BIS 1972-1974) were tax-like reserve requirements with no separate rate. Excluded.
- Sources checked: IRR 2021 and Reinhart 2002 chronologies (Austria), and BIS Annual Reports 1972, 1973 and 1974.

Considered and rejected by the researcher:

- Reinhart-Rogoff (2002) and Ilzetzki-Reinhart-Rogoff (2021) chronologies tag Austria 'Dual Market' only for Oct 1950 - May 1953, which is before the span. For 1972-1998 they give only 'De facto moving peg' and 'De facto peg' to the DM. No dual market falls in the span.
- 1971-74 'gentleman's agreement' requiring banks to deposit 40%, later 75%, of increases in schilling liabilities to non-residents in non-interest-bearing accounts at the National Bank (BIS Annual Reports 1972 and 1973). This is a tax-like reserve requirement and created no separate exchange rate.
- Nov 1972 - Jun 1974 'measures introduced in November 1972 limiting non-residents' purchases of Austrian securities and real estate' (BIS Annual Report 1974, p.153). These were quantitative limits on non-resident investment without a separate legal rate, so excluded by the rule.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff, Country Chronologies (updated Aug 2021), Austria entry: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories 1946-2001, Austria entry: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- BIS 42nd-44th Annual Reports (1972-1974), country and exchange-control sections: https://www.bis.org/publications/annual-report-1972.pdf, https://www.bis.org/publications/annual-report-1973.pdf, https://www.bis.org/publications/annual-report-1974.pdf

## BE (BEF Belgian franc)

- **1972-01 to 1990-03**: BLEU two-tier exchange market: regulated (official) market for current transactions, and free/financial market at a floating rate for capital transactions, including non-residents' capital transactions in Belgian francs. The regime began in 1954/55, before the span.
  - Source: https://www.nbb.be/doc/ts/publications/economicreview/1990/1990.08.01-BULL.pdf
  - "anticipant l'engagement qu'elles avaient pris en 1988 de supprimer le double marché des changes avant la fin de 1992, les autorités belges et luxembourgeoises ont levé, avec effet le 5 mars 1990, les dispositions de la réglementation sur le contrôle des changes qui faisaient encore obstacle aux transferts entre le marché libre et le marché réglementé des changes. Cette décision, qui signifiait en fait la suppression du double marché des changes, a été prise ..."

Verifier's notes:

- No change to 1972-01..1990-03. I verified the NBB Bulletin text verbatim, including the date 'avec effet le 5 mars 1990'. IRR 2021 agrees: 'July 18,1955--March 5, 1990 De facto peg /Dual market ... March 5, 1990-December 31, 1998 De facto peg German DM. Exchange markets are unified.'
- I verified the BIS Annual Report 1972 sentence showing that capital transactions went through the financial market in the span: 'the authorities enforced a strict separation of the two exchange markets — with the regulated market still being used for commercial transactions and the financial market for other exchange operations' (https://www.bis.org/publications/annual-report-1972.pdf). BIS 1972 also notes the financial franc stood at a premium (e.g. 'in the financial market it was at a premium of nearly 2 1/2 per cent, on 13th August'), so the two rates differed.
- Searched for a later formal abolition, for example in 1992-93. I found none. The March 1990 end stands, and March 1990 is included because 1-4 March were still under the dual market.

Considered and rejected by the researcher:

- The commission on increases in non-resident holdings of commercial francs (1973) and the limits on banks' net spot foreign liabilities (BIS Annual Report 1974) were tax-like measures inside the existing dual-market period. They are already covered by the 1972-01..1990-03 period and do not add a separate episode.
- After March 1990 the IRR chronology says 'Exchange markets are unified'. No later dual market up to 1998-12.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Belgium: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Belgium: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- National Bank of Belgium, Bulletin Aug-Sep 1990: https://www.nbb.be/doc/ts/publications/economicreview/1990/1990.08.01-BULL.pdf
- Ledent and Cassiers (2006), UCLouvain IRES DP 2006-32: https://sites.uclouvain.be/econ/DP/IRES/2006-32.pdf
- Reding and Viaene (1995), Weltwirtschaftliches Archiv: https://pure.unamur.be/ws/files/53945513/1995_RedingPEtAl_article.pdf
- BIS Annual Reports 1972-1974

## ES (ESP Spanish peseta)

- No separate-market month in the span.

Verifier's notes:

- No change: no dual-market month in 1972-01..1998-12. The IRR 2021 tag 'Peg to US dollar/Parallel Market' (17 Jul 1959 - 22 Jan 1974) refers to the illegal parallel market, which is excluded. From 1974 the chronology gives crawling bands/pegs only.
- I verified BIS Annual Report 1973: 'in mid-March it was made impossible for non-residents to repurchase foreign exchange with pesetas previously acquired through the sale of foreign exchange and at the same time payment of interest on non-resident peseta accounts was prohibited' (https://www.bis.org/publications/annual-report-1973.pdf). This was a blocking measure, alongside 50-100% reserve requirements on non-resident convertible peseta accounts. It created no separate rate, so it is excluded.
- Non-residents' 'pesetas interiores' accounts (merged into ordinary accounts by RD 1723/1985 from 1 Jan 1986) were an inconvertibility arrangement. A further search of BOE and Banco de España texts found no legally quoted separate rate. Excluded.
- Sep-Dec 1992 deposit requirements on banks' peseta lending to non-residents split onshore and offshore peseta interest rates, not the spot exchange rate. There was no legally separate exchange market, so they are excluded.
- Sources checked: IRR 2021 and Reinhart 2002 (Spain), BIS Annual Reports 1972-1974, BOE RD 1723/1985 and related BOE resolutions.

Considered and rejected by the researcher:

- The Reinhart-Rogoff 2002 and 2021 chronologies tag Spain 'Peg to US dollar/Parallel Market' for 17 July 1959 - 22 January 1974. 'Parallel market' there means an illegal free/black market, which the rule excludes. From Jan 1974 to 1998 they record only crawling bands/pegs with no dual market.
- 1971-73: 100% reserve requirements on increases in non-residents' convertible peseta accounts. Then 'in mid-March [1973] it was made impossible for non-residents to repurchase foreign exchange with pesetas previously acquired through the sale of foreign exchange' (BIS Annual Report 1973). These are controls and tax-like measures without a separate legal rate.
- Non-residents' 'pesetas interiores' (non-convertible) accounts existed until they were merged into 'pesetas ordinarias' by Real Decreto 1723/1985. They were an inconvertibility/blocked-account arrangement. I found no published source that documents a legal separate exchange rate for them.
- Capital controls reintroduced temporarily in September 1992 and removed at the end of 1992 (Bruegel: 'Capital controls were abolished in February 1992, but they were reintroduced temporarily in September 1992 ... and definitely abolished at the end of 1992'). These were deposit/reserve-type measures that separated onshore and offshore peseta interest rates (BPEA 1993), not exchange rates. No legally separate onshore/offshore exchange market.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Spain: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Spain: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- BIS Annual Reports 1972-1974 (Spain exchange-control passages)
- BOE Real Decreto 1723/1985 (non-resident peseta accounts): https://www.boe.es/eli/es/rd/1985/08/28/1723
- Bruegel, 'Spain: a tale of two crises': https://www.bruegel.org/blog-post/spain-tale-two-crises
- Eichengreen and Wyplosz, BPEA 1993:1: https://www.brookings.edu/wp-content/uploads/1993/01/1993a_bpea_eichengreen_wyplosz_branson_dornbusch.pdf

## FR (FRF French franc)

- **1972-01 to 1974-03**: Two-tier exchange market: official ('commercial') franc for trade and current transactions; free-floating 'financial' franc for all other transactions, including non-residents' capital and portfolio transactions in francs. The regime was introduced in August 1971, before the span.
  - Source: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
  - "August 21, 1971–March 19, 1973 De facto band/Dual market ... A dual market is introduced and CFA countries follow suit. March 19, 1973–March 21, 1974 Pre–announced band/Dual Market ... March 21, 1974–June 1974 Managed floating Exchange rates were unified."

Verifier's notes:

- No change to 1972-01..1974-03. I verified the IRR 2021 entries verbatim. BIS Annual Report 1972 confirms the coverage: 'A double exchange market was then introduced, with official intervention confined to the market for trade and (within certain limits) related items and for current official transactions. ... Meanwhile the "financial" franc had gone to a premium of some 4 per cent.' BIS Annual Report 1974 confirms the end: 'By the end of March, soon after the commercial and financial exchange markets were merged' (https://www.bis.org/publications/annual-report-1974.pdf). The FRBNY Monthly Review of Sept 1974 also reports that in March the French authorities 'terminated the two-tier exchange market'.
- Start-date disagreement (IRR 21 Aug 1971 vs BIS/Larousse 23 Aug 1971) is irrelevant because both fall before the span.
- I agree with excluding the 'devise-titre' (1969-71 and May 1981 - May 1986). It applied only to residents' outward portfolio investment, so non-residents' capital did not go through it.

Considered and rejected by the researcher:

- 'Devise-titre' (investment-currency) market: residents could buy foreign securities only with currency from other residents' sales of foreign securities. It ran 1969-71 and again May 1981 - May 1986 (OFCE Revue no. 6, per search excerpt; abolished by the Conseil des ministres of 21 May 1986). It applied only to residents' outward portfolio investment, not to non-residents' capital in francs, so it is excluded. BIS 1972 notes that in October 1971 residents' foreign-securities transactions were folded into the financial market, which is already inside the counted period.
- IRR/Reinhart-Rogoff tag 'Dual market' for 8 Aug 1969 - Dec 1970. This is before the span.
- 1981-86 exchange controls (e.g. tourist allowances) had no separate legal rate for non-residents' capital, so they are excluded.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), France: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, France: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- BIS Annual Reports 1972 and 1974
- Larousse Journal de l'année 1972 (Monnaie; Bourse)
- Reding and Viaene (1995)
- OFCE Revue no. 6 (devise-titre history, via search excerpt): https://ofce.sciences-po.fr/pdf/revue/6-026.pdf
- vie-publique.fr, Conseil des ministres 21 May 1986: https://www.vie-publique.fr/discours/156231-conseil-des-ministres-du-21-mai-1986-la-politique-monetaire

## GR (GRD Greek drachma)

- No separate-market month in the span.

Verifier's notes:

- No change: no dual-market month in 1972-01..2000-12. I verified that IRR 2021 tags Greece 'Dual Market' only for Feb 1947 - Apr 1950. For the span it gives bands, crawling pegs and a managed float; the 'Parallel market premium ... hits 31% in early 1981' note refers to an illegal parallel market, which is excluded.
- I verified the Bekaert-Harvey chronology (https://people.duke.edu/~charvey/Country_risk/chronology/greece.htm): '8606: Non-resident investments restricted through block accounts', '8608: Block account restrictions removed for European investors', and '940516: Remaining exchange controls on short-term capital movements' (lifted). These are controls and blocked accounts with no separate legal rate. Excluded.
- Sources checked: IRR 2021 and Reinhart 2002 (Greece), Bekaert-Harvey chronology, BIS Annual Reports 1972-1974.

Considered and rejected by the researcher:

- The Reinhart-Rogoff chronologies tag Greece 'Dual Market' only for 1947-1954, before the span. For 1972-2000 they give bands, crawling pegs and a managed float only. Their note that the 'Parallel market premium rises in this period and hits 31% in early 1981' (Dec 1977 - Jun 1981) refers to an illegal parallel market, which is excluded.
- June 1986: 'Non-resident investments restricted through block accounts' (Bekaert-Harvey Greece chronology), removed for European investors in August 1986. These were controls/blocked accounts. No separate legal exchange rate is documented.
- Liberalisation 1993-94 (remaining controls on short-term capital abolished 16 May 1994): controls only, no separate rate.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Greece: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Greece: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- Bekaert-Harvey Greece chronology: https://people.duke.edu/~charvey/Country_risk/chronology/greece.htm
- BIS Annual Reports 1972-1974

## IT (ITL Italian lira)

- **1973-01 to 1974-03**: Two-tier exchange market: commercial lira for current transactions; separate floating 'financial' lira for capital movements, including non-residents' capital transactions
  - Source: https://www.bis.org/publications/annual-report-1974.pdf
  - "A separate, floating rate for financial transactions was introduced on the 22nd of the month [January 1973] ... the commercial lira rose sharply against the dollar from its January low point to Lit. 623 on 22nd March, when the commercial and financial exchange markets were combined."

Verifier's notes:

- No change to 1973-01..1974-03. I verified BIS Annual Report 1973 ('prompting the authorities to introduce a two-tier market on 22nd January'), BIS Annual Report 1974 (quoted) and the Banca d'Italia 1973 abridged report. The Bank of Italy text reads: 'the foreign exchange markets were quoting two different, but both floating, rates for the lira: one for current transactions, the other for capital movements' and 'it was decided in March 1974 ... to abolish the two-tier market' (https://www.bancaditalia.it/pubblicazioni/relazione-annuale/1973/en_rel73_abridged_annualreport.pdf?language_id=1). FRBNY Monthly Review Sept 1974 adds a third confirmation: 'on March 22 the two-tier foreign exchange market was abolished in favor of a uniform market' (https://www.newyorkfed.org/medialibrary/media/research/monthly_review/1974_pdf/09_1_74.pdf).
- I agree with excluding the IRR/Reinhart 'dual rates' for Mar 1974 - Dec 1982 ('Different exchange rates arise for outward transfers of resident-owned capital'). That note concerns residents' outward capital. A search of the Banca d'Italia abridged reports for 1975-1978 found no two-tier market or separate legal rate. The only differing rate they describe is the discount on Italian banknotes abroad, which arose from violations of exchange rules. The 1977 report: 'In 1977 the discount on Italian bank-notes with respect to the official quotation of the lira in Switzerland ... fell to zero', which it links to stiffer 'penalties for violation of exchange regulations'. That is an illegal parallel market, so it is excluded.
- The 50% non-interest deposit on residents' capital exports (from July 1973) is tax-like and applies to residents only. Excluded.

Considered and rejected by the researcher:

- IRR (2021) also tags 'Dual market' for 22 Mar 1974 - Sept 1975 and Oct 1975 - Dec 1982, with the note 'There are dual rates. Different exchange rates arise for outward transfers of resident–owned capital.' Reinhart (2002) says 'There are dual rates' for the same period but does not tag it dual market. As described, this concerns residents' outward capital, not non-residents' capital in lire. The Bank of Italy states the two-tier market was abolished in March 1974. Excluded under the rule. Flagged as the main judgement call: if a reviewer finds AREAER text showing non-residents' capital went through a separate rate in 1974-82, this should be revisited.
- July 1973 requirement that residents exporting capital deposit 50% in a non-interest-bearing account (Bank of Italy 1973 report). This is a tax-like measure on residents only.
- The 'parallel' market for lira banknotes, where 'the lira was negotiated at an average of 4 percent below the financial market rate' and the Bank of Italy calls the flows 'unauthorised'. This is an illegal parallel market, so excluded.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Italy: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Italy: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- BIS Annual Reports 1973 and 1974
- Banca d'Italia abridged Annual Reports 1973-1977 (English): https://www.bancaditalia.it/pubblicazioni/relazione-annuale/1973/en_rel73_abridged_annualreport.pdf?language_id=1
- IMF WP 'An Analysis of the Process of Capital Liberalization in Italy': https://www.imf.org/en/publications/wp/issues/2016/12/30/an-analysis-of-the-process-of-capital-liberalization-in-italy-777/index.md
- Reding and Viaene (1995)

## NL (NLG Dutch guilder)

- **1972-01 to 1974-01**: 'O'-guilder (bond-guilder) closed circuit: a separate exchange market for guilders through which non-residents' purchases of Dutch guilder bonds from residents had to be settled. It traded at a premium when demand exceeded the pool. Introduced September 1971, before the span.
  - Source: https://www.bis.org/publications/annual-report-1974.pdf
  - "On 1st February 1974 the restrictions introduced in September 1971 on non-resident purchases of quoted guilder bonds from residents were lifted; this meant the abolition of the separate exchange market for guilders (the so-called "O"-guilder circuit) in which the proceeds of non-resident sales of such bonds were traded."

Verifier's notes:

- No change to 1972-01..1974-01. I verified both BIS quotes verbatim. BIS 1972: 'This measure created a new exchange market for guilders, in which the proceeds of such sales are traded'. BIS 1974: lifted 'On 1st February 1974', so January 1974 is the last month in force.
- Closed the researcher's evidence gap on whether the rate differed. ESB, 11 Sept 1974, R.A.R. van den Bosch, 'Het beleggingsverkeer met het buitenland' (https://esb.nu/jrg-59-editie-2968/): 'het Nederlandse obligatie-circuit (september 1971-januari 1974)' and 'Op momenten dat de vraag naar Nederlandse obligaties de waarde van de Pool overtrof, ontstond er een premie op deze obligatieguldens.' This confirms a separately priced O-guilder. It also notes the premium was 'vrijwel nihil' by end-1973, but the separate legal market still existed until the circuit was abolished.
- Date check: ESB and the Netherlands International Law Review ('September 1971 to January 1974') agree with BIS (lifted 1 Feb 1974). I reject a 1974-02 end because the lifting took effect on the first day of February.
- Remaining judgement call: IRR does not tag this circuit as a dual market. The rule explicitly counts a 'securities' currency market for non-residents' portfolio transactions, so the period stays.

Considered and rejected by the researcher:

- 1971-73 inflow controls: no interest on non-resident guilder deposits; in March 1973 a 50-80% reserve requirement on banks' net guilder liabilities to non-residents and a negative interest charge on increases in non-residents' deposits, withdrawn May 1973 (BIS Annual Reports 1972 and 1974). These are tax-like measures without a separate rate.
- IRR/Reinhart-Rogoff classify 1971-1998 as a crawling band/peg to the DM with no dual-market tag. This is noted as a disagreement for the O-guilder period (see date_notes).

Sources the researcher checked:

- BIS Annual Reports 1972, 1973, 1974 (Netherlands and exchange-control sections)
- Cambridge, Netherlands International Law Review, 'Units of account in Eurobonds', fn. 34
- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Netherlands: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Netherlands: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- ESB 'Aspecten van de Nederlandse betalingsbalans III' (no relevant content)

## PT (PTE Portuguese escudo)

- No separate-market month in the span.

Verifier's notes:

- No change: no dual-market month in 1972-01..1998-12. I verified that IRR 2021 gives only crawling bands/pegs. Its note 'The parallel premia shot up in August 1975 to 67% and again in February 1977' refers to an illegal parallel market, which is excluded.
- I verified the Bekaert-Harvey chronology (https://people.duke.edu/~charvey/Country_risk/chronology/portugal.htm). It lists controls and deposits ('900701: ... required to deposit the equivalent of 40% of these credits in a nonremunerated account'; '921116: The remaining exchange restrictions on capital transactions were lifted') but no separate exchange market or rate. Excluded as controls or tax-like measures.
- Sources checked: IRR 2021 and Reinhart 2002 (Portugal), Bekaert-Harvey chronology, BIS Annual Reports 1972-1974.

Considered and rejected by the researcher:

- The Reinhart-Rogoff chronologies show no dual market for Portugal in 1972-1998. Their note 'The parallel premia shot up in August 1975 to 67% and again in February 1977' refers to an illegal parallel market, which is excluded.
- July 1990 requirement that firms with foreign credits deposit 40% in a non-remunerated account at the Banco de Portugal; 25% non-interest deposit on foreign borrowing, dropped Sept 1992 (Bekaert-Harvey chronology). These are tax-like measures with no separate rate.
- Capital controls through 1992 (remaining restrictions lifted 16 Nov 1992 and Dec 1992), plus foreign-investment authorisation regimes. Controls only, with no separate legal exchange rate documented.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Portugal: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Reinhart (2002) Country Histories, Portugal: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- Bekaert-Harvey Portugal chronology: https://people.duke.edu/~charvey/Country_risk/chronology/portugal.htm
- BIS Annual Reports 1972-1974

## IS (ISK Icelandic krona)

- **2008-10 to 2019-03**: Legally segmented onshore/offshore krona market under the 2008 capital controls. Non-residents' offshore krónur could be traded only among non-residents, offshore, at a rate far below the onshore rate, or exited through CBI auctions and offers at separate prices. Ended when Act 14/2019 took effect on 5 March 2019.
  - Source: https://www.cb.is/library/Skraarsafn---EN/Capital-surveillance/Capital%20account%20liberalisation%20strategy.pdf
  - "the limited offshore trading in krónur still takes place at an exchange rate far below the onshore rate. The capital controls permit only internal trading in offshore krónur among non‐residents, while they restrict capital transactions between residents and non‐residents. Because of the controls, the foreign exchange markets do not converge to a joint equilibrium."

Verifier's notes:

- No change to 2008-10..2019-03. I verified the CBI strategy quote verbatim. The same CBI document dates the lock-out of non-residents to October 2008 ('found themselves locked out when the domestic foreign exchange market collapsed in October 2008').
- Added stronger start-date support. IMF Ex Post Evaluation (CR 12/91): 'in mid-October 2008 the Central Bank of Iceland (CBI) imposed tight controls and foreign exchange rationing through daily auctions' (https://www.sedlabanki.is/library/Skraarsafn/AGS/Iceland-Ex-Post-Evaluation.pdf). The alternative start, 2008-11, rests on the CBI statement that 'Before the capital controls took effect, the Central Bank issued guidelines ... On 28 November 2008, the Rules on Foreign Exchange were adopted'. I prefer 2008-10 because the October measures were imposed by the CBI itself and the offshore/onshore split dates from then. Medium confidence on the start month.
- I verified the end. Government/CBI release of 4 March 2019: 'The Act will enter into force tomorrow, 5 March 2019' and 'a separate offshore market for krónur no longer exists' (https://www.stjornarradid.is/raduneyti/utanrikisraduneytid/utanrikisradherra/stok-raeda-utanrikirradherra/2019-03-04-Removal-of-capital-controls-on-holders-of-offshore-kronur-and-reduction-of-special-reserve-requirement-on-capital-inflows). The last month is 2019-03. The 2017-03 alternative is rejected, as the researcher argued.
- IRR 2021 (Iceland) tags 'Dual Market' only for May 1977 - July 29, 1983, before the span. It gives 'Managed floating/De facto crawling band' for 2001-2019. I prefer the CBI and government texts because the rule explicitly counts legally segmented offshore markets.

Considered and rejected by the researcher:

- IRR/Reinhart-Rogoff tag 'Dual Market' (travel rate) for May 1977 - July 1983. This is before the span (span starts 1998-04).
- 1998-04 to 2008-09: no separate market. IRR records a de facto crawling band, then managed floating with inflation targeting from March 2001.
- Special reserve requirement on new capital inflows (June 2016 - March 2019, cut to 0% on 6 March 2019). This is a tax-like unremunerated reserve requirement. It falls inside the counted offshore-segmentation period and does not extend it.
- Alternative end date 2017-03 (general lifting of controls on 14 March 2017) rejected, as explained in date_notes.

Sources the researcher checked:

- Central Bank of Iceland, Capital account liberalisation strategy (25 March 2011): https://www.cb.is/library/Skraarsafn---EN/Capital-surveillance/Capital%20account%20liberalisation%20strategy.pdf
- Government of Iceland, Chronicle of economic events 2008: https://www.government.is/media/fjarmalaraduneyti-media/media/annall/Chronicle_of_economic_events_2008.pdf
- IMF Press Release 08/296 (Nov 2008): https://www.imf.org/external/np/sec/pr/2008/pr08296.htm
- IMF Iceland Ex Post Evaluation of Exceptional Access (CR 12/91): https://www.sedlabanki.is/library/Skraarsafn/AGS/Iceland-Ex-Post-Evaluation.pdf
- Government of Iceland release 12 March 2017: https://www.stjornarradid.is/raduneyti/utanrikisraduneytid/utanrikisradherra/stok-raeda-utanrikirradherra/2017-03-12-Iceland-Lifts-Capital-Controls
- Government of Iceland/CBI release 4 March 2019: https://www.stjornarradid.is/raduneyti/utanrikisraduneytid/utanrikisradherra/stok-raeda-utanrikirradherra/2019-03-04-Removal-of-capital-controls-on-holders-of-offshore-kronur-and-reduction-of-special-reserve-requirement-on-capital-inflows
- CBI press release No. 3/2020 (14 Jan 2020)
- Ilzetzki-Reinhart-Rogoff Country Chronologies (2021), Iceland; Reinhart (2002) Country Histories, Iceland

## BR (BRL Brazilian real (and predecessor currencies))

- **1989-01 to 1999-01**: Legal dual exchange market. The floating-rate market (Mercado de Câmbio de Taxas Flutuantes, the 'dollar-tourism' market) ran alongside the commercial/free-rate market, which gives the official/commercial rate. Reais held in non-resident (CC5) accounts of non-resident financial institutions, the 'international transfers in reais', could be converted into foreign currency only in the floating segment, at the floating-market rate. Borderline: registered FDI, portfolio (Annex I–IV) investment and loans were settled in the commercial market.
  - Source: https://www.gwu.edu/~ibi/minerva/Spring1998/paulo.muniz.pdf
  - "The new segment was created by the National Monetary Council Resolution No. 1552, dated December 22, 1988, followed by the Central Bank Circular No. 1402, dated December 29, 1988. The latter document provided the procedures to the new segment, including the date of inception: January 9, 1989. ... In fact, according to the new rules, if the non-resident is a financial institution, the balance of its account in domestic currency can anytime be converted into foreign currency and remitted to other country."

Verifier's notes:

- No change to the month bounds. Start 1989-01 is confirmed by the primary source, BCB Circular 1.402 of 29 Dec 1988, item 6: 'O mercado de câmbio de taxas flutuantes entrará em funcionamento em 09.01.89.' (https://normativos.bcb.gov.br/Lists/Normativos/Attachments/42057/Circ_1402_v2_L.pdf). The alternative 1988-12 (CMN Resolution 1.552 of 22 Dec 1988) is rejected because the market did not operate until 9 Jan 1989.
- Non-resident channel confirmed from the start. Goldfajn & Minella (NBER WP 11640) Appendix B: 'Resolution 1,552 12.22.88 ... Permission for authorized institutions to transfer their long foreign currency position to nonresident institutions in exchange for domestic currency.' Circular Letter 2,259 (20 Feb 1992) then added 'free accounts – financial institutions – floating exchange rate market' for non-resident financial institutions (https://scispace.com/pdf/capital-flows-and-controls-in-brazil-what-have-we-learned-3qhiamu6ls.pdf).
- End 1999-01 kept, but the researcher's description of Res. 2588 is corrected. Per the BCB's own text, Res. 2.588 of 25 Jan 1999 unified the banks' FX POSITIONS in the two segments, not literally the rates: 'determinou a unificação das posições de câmbio do Segmento de Câmbio de Taxas Flutuantes ... vigorando a partir de 1º de fevereiro de 1999'. Separate accounting records remained (https://www.bcb.gov.br/rex/MerCambio/Port/cambio991/1999-1Pol%C3%ADticaCambial.asp?frame=1). The Legal500 article's 'unification of the commercial and floating foreign exchange rates' is a secondary paraphrase. RR/IRR date the unification of the two rates to 18 Jan 1999 ('On January 18, 1999 the two rates were unified', https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf). Both dates put the last month at 1999-01. I prefer RR for the rate unification and the BCB date as the hard legal backstop.
- Caveat on materiality: Goldfajn–Minella say the floating and free rates 'were aligned in 1996'. Muniz (1998) says the floating-segment premium over the free-rate segment 'is virtually null since the last years, mainly due to the mentioned intervention of the Central Bank in the two markets'. The two separately determined, legally distinct rates still existed until Jan 1999, and RR/IRR keep the 'Dual market' tag to 18 Jan 1999, so the period is kept. If the parent requires a materially different rate, the alternative end is sometime in 1996 (no month is documented).
- Borderline status confirmed. BCB 'Simplification Measures' lists the free-rate (commercial) market's main operations as 'main capital transactions (direct and stock exchange investments, loans, etc.)'. Only the non-resident-account (CC5/TIR) conversions went through the floating market. The episode meets the rule's wording, because non-resident financial institutions' local-currency balances had to be converted at the floating rate, but mainstream foreign portfolio investors used the commercial rate. Hence medium confidence.
- Independent search found no missed episode. 1986-07 to 1988-12 had only the illegal parallel market (RR: 'September 1986–January 1989 Freely falling/Freely floating/Multiple rates. High parallel premium throughout'; Goldfajn–Minella: 'The "parallel" (or black) exchange market gained importance'). From 1999-02 there was no separate rate. Res. 3.265 (Mar 2005) only ended the legal segmentation. The IOF taxes are tax-like. Sources checked: RR (MPRA 13191) and IRR 2021 chronologies, BCB Circular 1.402, BCB 'Análise do Mercado de Câmbio' 1999-1, BCB 'Simplification Measures', Goldfajn–Minella, Muniz. The AREAER volumes could not be reached.

Considered and rejected by the researcher:

- 1986-07 to 1988-12: one official crawling-peg rate plus an illegal parallel ('black') market, which RR label 'multiple exchange rates / high parallel premium'. The parallel market was not a legal market, so it does not count. The floating market was created only on 22 Dec 1988 and opened on 9 Jan 1989.
- 1988–89 debt-to-equity conversion auctions (debt conversion at a discount). This was an optional conversion of external debt claims, not a separate exchange market through which non-residents' capital had to be settled. Not counted.
- IOF financial-transactions taxes on foreign inflows (1990s, and again 2009–2013) are tax-like measures that did not create a separate exchange rate. Not counted.
- 1999-02 to 2005-03: the two segments (MCTL/MCTF) stayed legally distinct until CMN Resolution 3265 of 4 Mar 2005, but the commercial and floating rates were unified from 1 Feb 1999 (Res. 2588). With no different rate, not counted.
- After 2005, retail 'tourism dollar' quotes differ from the commercial rate only through cash and card spreads. There is no separate legal market. Not counted.

Sources the researcher checked:

- Reinhart (2004/2002) 'A Modern History of Exchange Rate Arrangements: The Country Histories' (MPRA 13191), Brazil chronology: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- Ilzetzki–Reinhart–Rogoff country chronologies (updated Aug 2021): https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf
- Goldfajn & Minella, 'Capital Flows and Controls in Brazil: What Have We Learned?' NBER WP 11640 (its appendix chronology was compiled from the regulations and the IMF AREAER)
- Banco Central do Brasil, 'Simplification Measures in the Foreign Exchange Area'
- P. Muniz (1998), 'Creation and Evolution of the Flutuante Exchange Rate Segment in Brazil' (GWU Minerva)
- Legal500/Mondaq, 'The New Brazilian Foreign Exchange Policy' (3 Feb 1999)
- Migalhas, 'A unificação do mercado de câmbio no Brasil' (2005)
- SciELO REP article on Brazil's FX market (floating market described as 'a sort of legalized black-market')
- Tried but blocked: IMF AREAER volumes, IMF WP 97/115 (Cardoso–Goldfajn), IMF IEO 2003 Brazil annex

## CL (CLP Chilean peso)

- No separate-market month in the span.

Verifier's notes:

- No change. The researcher's rejection stands. RR/IRR tag 'Dual Market' through 2 Sep 1999 ('September 2, 1999–December 2001 Managed floating. Markets are unified'; for 25 Jun–16 Sep 1998, 'Rates are virtually the same in official and informal markets'). That tag refers to the legal informal market for non-financial transactions. Capital transactions had to go through the formal market, whose rate is the official/observed rate. Obstfeld (2007), https://eml.berkeley.edu/~obstfeld/280c_sp07/commission.pdf: 'Chile channeled transactions through a formal foreign exchange market ... An informal (but completely legal) informal foreign exchange market existed for non-financial transactions ... exporters and importers of capital were obliged to sell foreign exchange proceeds in the formal market.' Chapter XIV foreign capital contributions in foreign currency were settled ('liquidando las divisas') in the Mercado Cambiario Formal. Non-residents' capital was therefore not settled at a separate rate. The encaje/URR is tax-like and created no separate rate.
- Sources checked: RR (MPRA 13191) and IRR 2021 Chile chronologies, Obstfeld (2007), and search results on BCCh Compendium Chapter XIV. The 1997–99 text of Chapter XIV was not read directly, hence medium confidence.

Considered and rejected by the researcher:

- Formal vs informal exchange markets, which RR/IRR label 'Dual Market' up to 2 Sep 1999 ('Markets are unified'). The informal market was legal but served non-financial transactions. Capital-account transactions (foreign investment and credits) had to go through the formal market, whose rate is the official/observed rate. Non-residents' capital was therefore not settled at a separate rate. RR also note that rates in the official and informal markets were 'virtually the same' in 1998. Fails the rule. Sources: Obstfeld (2007), https://eml.berkeley.edu/~obstfeld/280c_sp07/commission.pdf, quote: 'On the financial account, prior to liberalization, Chile channeled transactions through a formal foreign exchange market consisting of the central bank, commercial banks, and specially authorized exchange trading houses. An informal (but completely legal) informal foreign exchange market existed for non-financial transactions ... Only by the mid-1990s had the discrepancy between formal and informal exchange rates essentially disappeared.' RR, https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf: 'June 25, 1998–September 16, 1998 ... Rates are virtually the same in official and informal markets.' and 'September 2, 1999–December 2001 Managed floating. Markets are unified.'
- Unremunerated reserve requirement (encaje) on capital inflows, in force at the start of the span and scrapped in the late 1990s (Obstfeld 2007: 'Chile still maintained, for some years afterward, its encaje or unremunerated reserve requirement on foreign capital inflows, but this was scrapped in the late 1990s'). It is tax-like and created no separate rate. Not counted.
- Chapter XIX debt-equity conversions and the 1980s dual/preferential rates fall before the span (1997-03 onward).

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Chile chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Chile (continued) entry
- Obstfeld (2007), 'International Finance and Growth in Developing Countries: What Have We Learned?'
- Banco Central de Chile exchange regulation pages (Compendium, Chapter XIV) via search results
- Search results referencing an IDB paper on Chilean dedollarization; the full text was blocked

## CO (COP Colombian peso)

- No separate-market month in the span.

Verifier's notes:

- No change. RR/IRR 'Multiple exchange rates' end on 21/24 Jan 1994, before the span starts ('January 24, 1994– June 28, 1999 De facto crawling band around US dollar', with no dual tag; IRR later 'Managed floating'). Banco de la República Res. Ext. 8/2000, Art. 7, item 3 (verified at https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_banrepublica_0008_2000.htm) requires 'Inversiones de capital del exterior en el país, así como los rendimientos asociados a las mismas' to be channelled through the regulated exchange market. The non-channelled free market was therefore not the market where non-residents' capital had to settle. Deposit requirements on inflows are tax-like.
- Sources checked: RR (MPRA 13191) and IRR 2021 Colombia chronologies, and BanRep Res. Ext. 8 de 2000.

Considered and rejected by the researcher:

- The regulated 'mercado cambiario' vs the 'free market' for operations that need not be channelled. Foreign capital investment in Colombia, and its returns, had to be channelled through the regulated exchange market, i.e. at the market/official rate. The free market was therefore not where non-residents' capital had to be settled. Not counted. Source: Banco de la República Resolución Externa 8 de 2000, Art. 7, https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_banrepublica_0008_2000.htm: 'Las siguientes operaciones de cambio deberán canalizarse obligatoriamente a través del mercado cambiario: ... 3. Inversiones de capital del exterior en el país, así como los rendimientos asociados a las mismas.'
- RR/IRR 'Multiple exchange rates' (exchange certificates era) end on 21/24 Jan 1994, before the span starts in 1995-05. RR: 'January 24, 1994– June 28, 1999 De facto crawling band around US dollar' with no dual-market tag.
- Deposit requirements on foreign borrowing and portfolio inflows (URR-type) are tax-like and created no separate rate. Not counted.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Colombia chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Colombia
- Banco de la República, Resolución Externa 8 de 2000 (compiled exchange regime), via DIAN normograma and banrep.gov.co

## MX (MXN Mexican peso)

- No separate-market month in the span.

Verifier's notes:

- No change. The controlled/free dual market ended with rate unification on 11 Nov 1991, before the span starts. RR: 'November 11, 1991–April 1992 De facto crawling peg to US dollar. The rates were unified in November 1991.' IRR from 1996 onward show only managed or free floating with no dual or parallel tag, and I found no legal segmented market for non-residents in 1998-12 to 2026-11.
- Sources checked: RR (MPRA 13191) and IRR 2021 Mexico chronologies.

Considered and rejected by the researcher:

- Controlled vs free exchange market dual system (1982–1991). It ended with rate unification on 11 Nov 1991, before the span starts in 1998-12. Source: RR, https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf: 'December 1988–November 11, 1991 Crawling Peg/Dual Market' and 'November 11, 1991–April 1992 De facto crawling peg to US dollar. The rates were unified in November 1991.'
- 1998-12 onward: IRR record managed or free floating with no dual or parallel tag ('April 1996–November 2001 Managed floating'; 'December 2001-December 2016 Managed floating'; 'January 2016-December 2019 Freely floating'). No legally separate market for non-residents was found.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Mexico chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Mexico

## PE (PEN Peruvian sol)

- No separate-market month in the span.

Verifier's notes:

- No change. Multiple rates were unified on 9 Aug 1990 (RR: 'August 9, 1990–November 1993 Freely falling/Freely floating. Unification of rates.'). IRR show only crawling or moving bands with no dual tag from 2003. The 2008 BCRP marginal reserve requirements on non-resident sol deposits and the CD restrictions are tax-like or quantity measures with no separate rate.
- Sources checked: RR (MPRA 13191) and IRR 2021 Peru chronologies, and the researcher's Yale New Bagehot citation (not re-opened).

Considered and rejected by the researcher:

- Multiple-rate regimes of the 1970s–1980s were unified on 9 Aug 1990, long before the span starts in 2003-10. RR: 'August 9, 1990–November 1993 Freely falling/Freely floating. Unification of rates.' https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- 2008 BCRP marginal reserve requirement on non-resident sol deposits (raised to 120% on 28 Apr 2008, cut to 35% in Nov 2008) and measures discouraging non-resident holdings of BCRP CDs. These are tax-like and quantity measures with no separate legal rate. Not counted. Source: https://newbagehot.yale.edu/node/313, 'a 120% marginal reserve requirement on increases in nonresident sol-denominated deposits'.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Peru chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Peru
- Yale New Bagehot Project case on Peru reserve requirements
- BCRP Annual Report 2008 (search results)

## ZA (ZAR South African rand)

- **1981-01 to 1983-02**: Financial rand / commercial rand dual exchange rate system, in force since Jan 1979 (successor to the securities rand). The local sale proceeds of non-residents' South African securities, real estate and equity investments were 'financial rand', transferable among non-residents at the financial rand rate. Abolished with effect from Monday 7 Feb 1983.
  - Source: https://www.resbank.co.za/content/dam/sarb/publications/quarterly-bulletins/quarterly-bulletin-publications/1983/5248/03Statement-on-the-abolition-of-exchange-control-over-non-residents.pdf
  - "With effect from 7 February 1983 exchange control over non-residents will accordingly be abolished. This implies the disappearance of the "financial rand" and of the dual exchange rate system ... In future the local proceeds of sales of quoted and unquoted South African securities, real estate and other equity investments held by non-residents will no longer be designated "financial rand" but will be freely transferable from South Africa through normal banking channels at the ruling unitary rate of exchange for the rand."
- **1985-09 to 1995-03**: Financial rand dual exchange rate system, reintroduced with the 1 Sep 1985 debt standstill. Local sale proceeds of non-resident-owned South African investments had to be held as financial rand balances, transferable between non-residents and eligible for reinvestment, at the financial rand rate. Terminated from Monday 13 Mar 1995.
  - Source: https://www.resbank.co.za/content/dam/sarb/publications/quarterly-bulletins/quarterly-bulletin-publications/1995/5175/03Statement-issued-by-Mr-C.F.-Liebenberg--Minister-of-Finance--on-the-abolition-of-the-financial-rand-system.pdf
  - "The financial rand or dual exchange rate system as applied in South Africa at this stage had its origin in the exchange control measures introduced on 1 September 1985 ... a restriction on the convertibility into foreign currency of the local sale proceeds of non-resident-owned South African investments. These proceeds had to be retained in South Africa with South African authorised dealers in foreign exchange in the form of financial rand balances. ... as from Monday, 13 March 1995, the exchange control restrictions on the free convertibility and repatriation of the local sale proceeds of non-resident owned South African investments will be repealed. The financial rand and the dual exchange rate system will thereby effectively be terminated."

Verifier's notes:

- No change to either period. I opened and checked the quotes in the SARB 1983 and 1995 Minister of Finance statements (OCR-cleaned). The 1983 statement fixes the abolition at 'from 08h30 on Monday, 7 February 1983', so 1–6 Feb 1983 were still dual and 1983-02 is included. RR/IRR agree ('January 24, 1979–February 7, 1983 Managed floating/Dual Rate'; 'September 2, 1985–March 13, 1995 Dual Rate/Managed floating').
- Start of the second period confirmed by SARB QB 1985 (https://www.resbank.co.za/content/dam/sarb/publications/quarterly-bulletins/quarterly-bulletin-publications/1985/5238/02Quarterly-economic-review.pdf): 'These restrictions, as announced on 1 September, basically comprised the introduction of a four-month "standstill" period for foreign debt repayments and the reintroduction of the financial rand system.' The FX market was closed 28 Aug–1 Sep 1985 and reopened on 2 Sep 1985, so August 1985 is excluded.
- I dropped Wikipedia as a supporting source; the SARB primary statements are sufficient.
- Independent check for missed episodes found none. For 1983-02 to 1985-08, the 1983 statement says emigrants' domestic assets 'will also continue to be "blocked" on the same basis as in the past'. That is a restriction with no separate market rate. After 13 Mar 1995, the 1995 statement says South Africa 'will therefore have only one unitary exchange rate that will apply to both current and capital transactions between residents and non-residents'. Later emigrant blocked-asset rules and exit levies are restrictions or tax-like measures. Sources checked: SARB statements of 1983 and 1995, SARB QB 1985, RR (MPRA 13191) and IRR 2021 South Africa chronologies.

Considered and rejected by the researcher:

- 1983-02 to 1985-08: unitary rand. The 1983 statement says non-residents' sale proceeds became 'freely transferable ... at the ruling unitary rate'. Emigrants' domestic assets stayed 'blocked', but that is a restriction and the sources give no separate legal rate for non-residents' capital. Not counted.
- After 13 Mar 1995: exchange controls stayed on residents only, and the 1995 statement says there is 'only one unitary exchange rate that will apply to both current and capital transactions between residents and non-residents'. Later emigrant blocked-asset rules and exit charges are restrictions or tax-like measures with no separate rate. Not counted.
- Securities rand and blocked rand (1961–1979) fall before the span.

Sources the researcher checked:

- SARB Quarterly Bulletin: Minister of Finance statement on abolition of exchange control over non-residents (5 Feb 1983)
- SARB Quarterly Bulletin 1985, Quarterly economic review
- SARB Quarterly Bulletin 1995: Minister of Finance statement on abolition of the financial rand (10 Mar 1995)
- Reinhart country histories (MPRA 13191), South Africa chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, South Africa
- Wikipedia, 'Financial rand'

## IL (ILS Israeli new shekel)

- No separate-market month in the span.

Verifier's notes:

- No change. RR: 'October 28, 1977–September, 1985 ... Multiple rates abolished'. From February 1991 RR/IRR show only a de facto crawling band or managed floating ('February 1991-December 2019'), with no dual or parallel tag. The remaining 1993–2002 FX controls on residents and institutional investors were general controls with no separate legal rate.
- Sources checked: RR (MPRA 13191) and IRR 2021 Israel chronologies, and the researcher's Bank of Israel liberalization press release (not re-opened).

Considered and rejected by the researcher:

- Multiple exchange rates were abolished on 28 Oct 1977, before the span starts in 1993-08. RR: 'October 28, 1977–September, 1985 Freely falling/Managed floating. Multiple rates abolished and the peg to a basket of currencies discontinued.' From Feb 1991 RR/IRR record only a crawling band or managed floating with no dual or parallel tag. https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- Remaining foreign-exchange controls in 1993–2002 (removed largely in May 1998, last restriction on institutional investors lifted on 1 Jan 2003) were general controls without a separate legal rate. Not counted. Bank of Israel, https://boi.org.il/en/communication-and-publications/press-releases/another-step-in-the-liberalization-of-the-fx-market-towards-full-convertibility-of-the-sheqel, describes May 1998 as the point when 'all restrictions on foreign currency transactions were removed' except those for provident funds, insurance companies and pension funds and long-dated futures with nonresidents.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Israel chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Israel
- Bank of Israel press releases on FX liberalization (Sep 2000) and on the Foreign Exchange Activity Department study of financial account liberalization
- Search results citing the Bank of Israel 2002 Annual Report (liberalization completed 1 Jan 2003)

## TR (TRY Turkish lira)

- No separate-market month in the span.

Verifier's notes:

- No change. IRR show 'February, 2001-March 2003 Freely falling/Freely floating', 'April 2003—December 2010 Freely floating', 'January 2010-July 2018 Managed floating' and 'August 2018-May 2019 Freely falling', with no dual tag. The 2018–2020 BRSA caps on swaps and forwards with offshore counterparties limited offshore access to TRY liquidity but created no legally separate onshore/offshore exchange rate. The 2021–23 FX-protected deposits and export surrender requirements were resident-side measures at market rates.
- Sources checked: RR (MPRA 13191) and IRR 2021 Turkey chronologies, and the researcher's Clifford Chance 2020 briefing (not re-opened).

Considered and rejected by the researcher:

- Multiple exchange rates and parallel market tags end in 1983 (RR: 'March 22, 1983–April 1984 Managed floating'). Since 2001 IRR record only floating or managed floating ('February, 2001-March 2003 Freely falling/Freely floating'; 'April 2003—December 2010 Freely floating'; 'January 2010-July 2018 Managed floating'; 'August 2018-May 2019 Freely falling'), with no dual-market tag.
- Aug 2018 to 2020s: BRSA/BDDK limits on Turkish banks' FX swap, forward and other derivative transactions with foreign counterparties (25% of capital, later 10%, then 1% in Apr 2020). These caused offshore TRY money-market squeezes but were quantity limits on non-residents' access to lira liquidity. They did not create a legally separate onshore/offshore market with its own exchange rate. Not counted. Source: Clifford Chance (Apr 2020), https://www.cliffordchance.com/content/dam/cliffordchance/briefings/2020/04/coronavirus-updates-turkey-tightens-restrictions-on-fx-swaps.pdf: 'Starting from August 2018 the BRSA commenced to introduce various restrictions on foreign counterparties' access to TRY liquidity by way of swap, option, future, forward or other derivative trades entered into between Turkish banks and offshore counterparties.'
- Resident-only schemes in 2021–2023, such as FX-protected lira deposits and exporters' surrender requirements, did not set a separate rate for non-residents' capital. Not counted.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Turkey chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Turkey
- Clifford Chance briefing on Turkish FX swap restrictions (Apr 2020)
- News and search results on the 2018–2020 BDDK swap limits (Bloomberg, Daily Sabah)

## HU (HUF Hungarian forint)

- No separate-market month in the span.

Verifier's notes:

- No change. Commercial and non-commercial (tourist) rates were unified in October 1981 (monetaryframeworks.org/hungary: 'multiple exchange rates unified October 1981'). The site describes 1987–94 only as an adjustable peg with ad hoc devaluations and no dual rate.
- RR/IRR 'Multiple rates' tag through 1 Jul 1992: no documentation found of a separate rate for non-residents' capital. A search-result snippet of IMF Occasional Paper 83 (Boote & Somogyi 1991, 'Economic Reform in Hungary Since 1968'; full text blocked) points to the residual multiplicity being trade-related (CMEA/transferable-ruble trade): 'With the demise of the old CMEA trading arrangements, this rate applies to all trade transactions.' That would be a current-account/trade rate, excluded by the rule.
- Sources checked: RR (MPRA 13191) and IRR 2021 Hungary chronologies, monetaryframeworks.org, MNB '70 years of the forint' (no mention of post-1981 dual rates), and search results for IMF OP 83 and the 1981 unification. The AREAER volumes for Hungary 1987–1992 and the IMF eLibrary were blocked, hence medium confidence.

Considered and rejected by the researcher:

- Commercial vs non-commercial exchange rates were unified in October 1981, before the span starts in 1987-02. Source: https://monetaryframeworks.org/hungary/, 'multiple exchange rates unified October 1981'.
- RR/IRR still tag 1957 to 1 Jul 1992 as 'De facto crawling band/Multiple exchange rates' (https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf: 'April 1, 1957–July 1, 1992 De Facto crawling band around the DM/Multiple rates'). I found no documentation of a legally separate exchange market or separate official rate for non-residents' capital or portfolio transactions in 1987–1992. The RR tag likely reflects the illegal parallel market or pre-1981 history. Not counted, but flagged as unverified because the IMF AREAER text for Hungary in 1987–1992 could not be accessed.
- Later capital controls (before Article VIII and OECD liberalization) and the 2001–2008 exchange-rate band had no separate rate. Not counted.

Sources the researcher checked:

- Reinhart country histories (MPRA 13191), Hungary chronology
- Ilzetzki–Reinhart–Rogoff chronologies 2021 update, Hungary
- monetaryframeworks.org Hungary page
- MNB, '70 years of the forint' (describes only the 1950s dual rate)
- Search results: Friedländer chapter on Hungary's West trade policy (non-commercial rate unified with the trade rate in 1981); 1987 UK–Hungary investment agreement (transfers at the rate applicable under the exchange regulations in force)

## CZ (CZK Czech koruna)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the researcher's empty list. The IRR 2021 chronology, which I read in full, has no dual or parallel market entry for the Czech Republic from 1996: 'February 28, 1996–May 27, 1997 De facto crawling band ... May 27, 1997–December 1998 De facto crawling band ... January 1999-December 2019 De facto moving band'.
- May 1997 (CNB informally asked banks to limit koruna liquidity to non-residents): rejection upheld. Per CNB WP 2/1998, the request was informal, was not a legal separate market, and the divergence it produced was in offshore and onshore interest rates, not in a separate exchange rate for non-resident capital.
- Sources checked: IRR chronologies (https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf) and the researcher's CNB WP 2/1998 citation. No missed episode found.

Considered and rejected by the researcher:

- May 1997 koruna turbulence: the CNB informally asked banks to restrict koruna liquidity to non-residents (an informal offshore/onshore money-market squeeze around 15 May to June 1997). This was an informal request, not a legal separate market, and no separate exchange rate for non-residents' capital is documented. CNB WP 2/1998 (https://www.cnb.cz/export/sites/cnb/en/economic-research/.galleries/research_publications/mp_wp/download/a-wp2-98.pdf): 'The CNB took an additional measure asking commercial banks to informally limit non-resident access to the koruna.' The same paper calls it 'an attempt to informally limit the liquidity of the external market (i.e. off-shore)'. The divergence it describes is in interest rates and liquidity, not in exchange rates. Rejected.
- Reinhart (2002) and the Ilzetzki-Reinhart-Rogoff (2021) chronologies list no dual market, parallel market or multiple rates for the Czech Republic from 1996 onward: crawling band to 27 May 1997, then managed float / moving band around the DM and euro through 2019.

Sources the researcher checked:

- Reinhart (2002) country histories, MPRA 13191: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Czech Republic entry)
- Ilzetzki-Reinhart-Rogoff country chronologies (updated 27 Aug 2021): https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Czech Republic entry)
- CNB Working Paper 2/1998 'Koruna Exchange Rate Turbulence in May 1997': https://www.cnb.cz/export/sites/cnb/en/economic-research/.galleries/research_publications/mp_wp/download/a-wp2-98.pdf

## PL (PLN Polish zloty)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list and reject the RR/IRR 'Dual Market' label for the in-span months 1993-02 to 1995-05. IRR text: 'May 17, 1991–April 1993 Freely falling/Dual Market ... May 1993–May 16, 1995 Dual Market/Crawling peg ... There is no parallel market data for this period'. The 'dual market' is the parallel market legalised on 15 March 1989 (IRR: 'March 15, 1989–January 1, 1990 ... Parallel market is legalized'), i.e. the kantor (exchange bureau) cash market. No source I found or that the researcher cites says non-residents' capital or portfolio transactions had to be settled at the kantor rate. The OECD 1992 survey says the kantor rate was held 'within a narrow band of the official rate' and that foreign investors' profits and capital gains were repatriated through the system at the commercial rate. Under the rule this is an official vs legal free market used for residents' private cash transactions, not a compulsory separate rate for non-resident capital. Flag for the reviewer: if the RR label were applied mechanically, the in-span months would be 1993-02 to 1995-05 (crawling band from 16 May 1995).
- Kokoszczynski (IMF seminar 2001, https://www.imf.org/external/pubs/ft/seminar/2001/err/eng/kokos.pdf) mentions only the 1990 unification ('initial uniform exchange rate of zloty vs. US dollar established at the onset of foreign trade liberalization and internal convertibility') and the May 1995 move to a crawling band. It describes no separate rate for non-residents in 1993-95.
- No missed episode found after May 1995 (crawling band, then float from April 2000).

Considered and rejected by the researcher:

- Borderline, flagged for the reviewer. Reinhart-Rogoff and Ilzetzki-Reinhart-Rogoff classify Poland as 'Freely falling/Dual Market' for 17 May 1991 to April 1993 and as 'Dual Market/Crawling peg' for May 1993 to 16 May 1995. IRR text: 'May 1993-May 16, 1995 Dual Market/Crawling peg ... Official rate is set as a pre announced crawling peg to US dollar. There is no parallel market data for this period.' The 'dual market' is the parallel market legalised on 15 March 1989, i.e. the kantor (exchange bureau) market for private transactions, running alongside the unified official/commercial rate. That market served residents' private transactions. Non-resident investors' profits and capital were converted and repatriated through the banking system at the commercial rate, and the kantor rate was held within a narrow band of the official rate. OECD Economic Survey of Poland 1992 (https://www.oecd.org/content/dam/oecd/en/publications/reports/1992/01/oecd-economic-surveys-poland-1992_g1g171c5/eco_surveys-pol-1992-en.pdf): 'it proved possible to stabilise the kantor rate within a narrow band of the official rate'; 'given commitments to limit movements of the zloty in the parallel market for private transactions relative to the commercial rate'; and, on the July 1991 Foreign Investment Law, 'after-tax profits of a foreign partner can be converted and repatriated, as can capital gains on the sale of assets.' No source says non-residents' capital or portfolio transactions had to be settled at the kantor rate, so this fails the rule. If the reviewer instead applies the RR 'Dual Market' label mechanically, the in-span months would be 1993-02 to 1995-05.
- 1 January 1990 unification ('initial uniform exchange rate of zloty vs. US dollar established at the onset of foreign trade liberalization and internal convertibility', Kokoszczynski, IMF seminar 2001). This is before the span.
- After May 1995: crawling band, then float from 12 April 2000. No separate rate. Offshore non-deliverable forward (NDF) market only.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Poland entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Poland entry)
- OECD Economic Surveys: Poland 1992: https://www.oecd.org/content/dam/oecd/en/publications/reports/1992/01/oecd-economic-surveys-poland-1992_g1g171c5/eco_surveys-pol-1992-en.pdf
- Kokoszczynski, 'From Fixed to Floating: Other Country Experiences: The Case of Poland', IMF seminar March 2001: https://www.imf.org/external/pubs/ft/seminar/2001/err/eng/kokos.pdf
- Bekaert-Harvey financial liberalization chronology, Poland: https://people.duke.edu/~charvey/Country_Risk/chronology/poland.htm

## RO (RON Romanian leu)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list. IRR's Romania dual and multiple-rate entries ('July 1957–January 1990 Dual Market/ Multiple exchange rates'; 'February 1990–November 11, 1991 Freely falling/Freely floating/Dual Market') end before the span. From 'April 2001–June 2006 Managed floating/ De facto band' through 'December 2012-December 2019 De facto crawling peg' there is no dual or parallel market.
- The 2003-2006 staged opening to non-residents (interbank access in 2005, full liberalisation on 1 September 2006) was a set of restrictions with no separate legal rate. Rejection upheld. No missed episode found.

Considered and rejected by the researcher:

- The pre-1997 dual and multiple exchange markets (IRR: 'July 1957-January 1990 Dual Market/ Multiple exchange rates'; 'February 1990-November 11, 1991 Freely falling/Freely floating/Dual Market') are outside the span, which starts 2003-02.
- 2003-2006 staged capital-account liberalisation: non-residents got access to the interbank FX market in March 2005 and to leu time deposits on 11 April 2005, with full liberalisation on 1 September 2006. These were restrictions without a separate legal rate, so they do not count. Global Custodian, 14 Aug 2006 (https://www.globalcustodian.com/romania-relaxes-foreign-exchange-controls): 'The National Bank of Romania has announced that from 1 September 2006 all foreign exchange operations ... between residents and non-residents will no longer require approval by the central bank.'
- IRR classifies Romania from 2001 onward as managed floating / de facto band / crawling band or peg to the euro, with no dual or parallel market noted.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Romania entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Romania entry)
- Global Custodian 'Romania Relaxes Foreign Exchange Controls' (2006): https://www.globalcustodian.com/romania-relaxes-foreign-exchange-controls
- IMF PIN 06/49 (Romania 2006 Article IV): https://www.imf.org/external/np/sec/pn/2006/pn0649.htm

## IN (INR Indian rupee)

- **1992-03 to 1993-02**: Dual official/market exchange rate (Liberalised Exchange Rate Management System, LERMS). 40% of exchange earnings were surrendered at the RBI official rate, which was used only for essential imports and government debt service. All other transactions, including all capital-account transactions, went through the legal free-market (FEDAI) rate.
  - Source: https://www.rbi.org.in/scripts/PublicationsView.aspx?id=10847
  - "the Liberalised Exchange Rate Management System (LERMS) involving dual exchange rate system was instituted in March 1992 ... a downward adjustment in the official exchange rate took place in early December 1992 and ultimate convergence of the dual rates was made effective from March 1, 1993."

Verifier's notes:

- Period 1992-03 to 1993-02 confirmed, dates unchanged. I re-read the RBI publication (id=10847) and it matches the researcher's quote. It also gives the split: 40% of exchange earnings surrendered 'at an official rate determined by the Reserve Bank', which the RBI sold only for 'oil, fertiliser and life saving drugs' and government debt service, while 'The balance 60 per cent of exchange earnings was to be converted at rates determined by the market.'
- Rule fit, i.e. that non-resident capital went through the market rate, confirmed. Encyclopedia of India (https://www.encyclopedia.com/international/encyclopedias-almanacs-transcripts-and-maps/balance-payments-exchange-rate-policy): 'All capital account transactions (except IMF and multilateral flows against rupee expenditure) were also at the market rate.' A search snippet of the March 1992 RBI Bulletin says 'for permissible transactions of a capital nature the free market rate will be applicable'; I could not open the full text (captcha). Because non-resident capital was settled at the market rate, which differed from the official rate, this is not the excluded case of 'current-account only rates with capital at the official rate'.
- Bounds: Bekaert-Harvey (https://people.duke.edu/~charvey/Country_Risk/chronology/india.htm) gives '920301: Dual rate system was created.' and '930301: The rate system was unified at the Interbank Free Rate'. An RBI table note seen only as a search snippet (I did not open the rate table, per the rules) says the dual structure 'remained in operation from March 1, 1992 to February 28, 1993.' Unification took effect on 1 March 1993, so February 1993 is the last month.
- Source disagreement noted: RR and IRR do not label March 1992 to February 1993 as a dual market ('August 1991–June 1995 De facto peg ... parallel market premium rose to 27% in February'). That comment concerns the illegal parallel market. I prefer the RBI primary sources.
- No missed episode in 1972-1991 or after 1993. IRR shows a single official rate (peg to the UK pound to September 1975, then basket-based bands and crawling pegs) with no dual market. The Exim scrip scheme (July 1991 to February 1992) applied to current-account trade only. Rejection upheld.

Considered and rejected by the researcher:

- Eximscrip scheme (July 1991 to February 1992): tradeable import entitlements given to exporters, effectively a premium rate for current-account trade only. Non-residents' capital went through the official rate, so this fails the rule (residents' current-account only).
- Illegal hawala/parallel market throughout 1972-1991 and after: illegal, so excluded. The RR/IRR comments, e.g. 'parallel market premium rose to 27% in February [1993]', refer to this illegal market.
- 1972-1992 pegs and baskets (RR/IRR: peg to UK pound to September 1975, basket-based crawling band and crawling peg afterwards): a single official rate, with capital controls but no separate legal rate.
- Post-March 1993 managed float with capital controls and offshore INR NDF trading: no legal separate onshore rate, and the NDF is non-deliverable and offshore.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (India entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (India entry)
- RBI 'Foreign Exchange Reserves' chapter: https://www.rbi.org.in/scripts/PublicationsView.aspx?id=10847
- RBI 'Exchange rate management' publication: https://www.rbi.org.in/scripts/PublicationsView.aspx?id=12252
- RBI chronology 1991-2000: https://rbi.org.in/commonman/English/History/Scripts/Chron1991to2000.aspx
- RBI LERMS press release Feb 1992 (captcha-blocked): https://rbidocs.rbi.org.in/rdocs/PressRelease/PDFs/LIBERALISED_2902199274B4B3A2DAA04D8E85CAE9CE9CC203FB.PDF
- Encyclopedia of India, 'Balance of Payments: Exchange Rate Policy': https://www.encyclopedia.com/international/encyclopedias-almanacs-transcripts-and-maps/balance-payments-exchange-rate-policy
- IMF Occasional Paper 190 appendix (India's capital account liberalisation): https://www.imf.org/external/pubs/ft/op/op190/pdf/appendix.pdf
- Bekaert-Harvey chronology, India: https://people.duke.edu/~charvey/Country_Risk/chronology/india.htm

## ID (IDR Indonesian rupiah)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list. IRR entries in span: 'April 1999–June 2007 De facto crawling band', 'July 2007-February 2014 Crawling band', 'March 2014-December 2019 De facto crawling band/Managed floating'. These have no dual or parallel tag. IRR's only recent dual-rate note ('A dual rate comes into effect briefly in February 1998, when a subsidized rate was applied to certain food imports') falls before the span and covered current-account imports only.
- The Bank Indonesia limits on rupiah transactions with non-residents (PBI 7/14/2005) are general controls inside a single free-exchange system with no separate legal rate. The offshore NDF market is non-deliverable. Rejections upheld.

Considered and rejected by the researcher:

- Bank Indonesia restrictions on rupiah transactions with non-residents: PBI 3/3/2001 (January 2001) and PBI 7/14/PBI/2005 (June 2005, in force during the span). These limit rupiah transfers, lending and derivatives with foreign parties but sit inside a single free-exchange system, with no separate legal rate. PBI 7/14/2005 recital: 'whereas the free foreign exchange system applied in Indonesia has accelerated the expansion and integration of the Indonesian financial market into the global financial market' (https://www.bi.go.id/en/publikasi/peraturan/Documents/595ad1bef26647be968e782f2f5931ccpbi71405engrev.pdf). This is a general control without a separate rate. Rejected.
- Offshore IDR NDF market: non-deliverable and offshore, not a legal market where non-residents' capital is settled. Rejected.
- IRR notes 'A dual rate comes into effect briefly in February 1998, when a subsidized rate was applied to certain food imports'. This is before the span (2005-08) and applied only to current-account imports.

Sources the researcher checked:

- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Indonesia entry: 'April 1999-June 2007 De facto crawling band'; 'July 2007-February 2014 Crawling band'; 'March 2014-December 2019 De facto crawling band/Managed floating')
- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf
- Bank Indonesia Regulation 7/14/PBI/2005 (unofficial translation): https://www.bi.go.id/en/publikasi/peraturan/Documents/595ad1bef26647be968e782f2f5931ccpbi71405engrev.pdf
- Bekaert-Harvey chronology, Indonesia: https://people.duke.edu/~charvey/Country_Risk/chronology/indonesia.htm

## KR (KRW Korean won)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list. IRR: 'December 17, 1997–June 1998 Freely falling ... The won was allowed to float'; 'July 1998– March 2015 De facto moving band'; 'April 2015-December 2019 De facto moving band'. There is no dual or parallel tag after 1980.
- The offshore KRW NDF market and the post-2010 macroprudential measures (FX derivative position limits, levy on non-core FX liabilities) did not create a separate legal rate. Rejections upheld. No missed episode found.

Considered and rejected by the researcher:

- Free float since 16 December 1997, i.e. before the span (1999-06). Bank of Korea (https://bok.or.kr/eng/main/contents.do?menuNo=400186): 'the daily fluctuation limits for the interbank exchange rate were abolished' and 'Korea's exchange rate system was shifted to a free-floating system.' There is a single market rate, and the Foreign Exchange Transactions Act of April 1999 liberalised capital transactions without creating a separate rate.
- Offshore KRW NDF market and later macroprudential FX measures (derivative position limits, levy on non-core FX liabilities): non-deliverable offshore trading and tax-like or quantitative measures. None of the sources checked document a separate legal rate. Rejected.
- RR (2002) and IRR (2021) chronologies: Korea is 'Freely falling' to June 1998, then 'De facto moving band' (July 1998-March 2015 and April 2015-December 2019), with no dual or parallel market noted.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Korea entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Korea entry)
- Bank of Korea, Exchange Rate System: https://bok.or.kr/eng/main/contents.do?menuNo=400186
- Bekaert-Harvey chronology, Korea: https://people.duke.edu/~charvey/Country_Risk/chronology/korea.htm

## MY (MYR Malaysian ringgit)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list. IRR: 'August 1997–September 30, 1998 Freely floating'; 'September 30, 1998–June 2005 Peg US dollar'; then moving band or managed float. There is no dual or parallel tag after 1952.
- August 1997 swap limits: I tried to find a documented separate offshore spot rate at which non-residents' capital had to be settled and found none. The documented segmentation is in offshore and onshore interest and swap rates, and BNM exempted genuine investment and spot ringgit purchases. Rejection upheld as a quantitative control without a separate legal rate. If counted it would be 1997-08 to 1998-08.
- September 1998 controls and the February 1999 to 2001 exit levy: BNM's own account is that the controls 'led to the elimination of the offshore ringgit market' and that 'ringgit trading overseas ceased to exist' (BNM, Significant milestones in the Malaysian FX market, seen as a search snippet: https://www.bnm.gov.my/web/guest/significant-milestones-in-the-malaysian-foreign-exchange-market). So no legal separate onshore/offshore rate existed, and the exit levy was tax-like with no separate market. Rejection upheld.
- The 2016 action against the offshore NDF market created no separate rate. Rejection upheld.

Considered and rejected by the researcher:

- 4 August 1997 swap limits (to Sept 1998): non-commercial offer-side ringgit swaps with foreign customers were capped at USD 2 million, with genuine portfolio and FDI excluded. The aim was 'To delink the offshore ringgit market from its onshore counterpart', and IMF OP190 says 'As a result, wide spreads emerged between domestic and offshore interest rates.' The segmentation documented is in interest rates, not a separate exchange rate at which non-residents' capital had to be settled, and the measure is a quantitative limit. Borderline but rejected (would be 1997-08..1998-08 if counted).
- 1 September 1998 controls (in span): ringgit pegged at RM3.80; offshore ringgit had to be repatriated by 1 October 1998; licensed offshore banks were barred from trading ringgit assets; a 12-month holding period applied to non-residents' portfolio proceeds. These measures abolished the offshore market rather than creating a legal separate rate. OP190: 'Available evidence suggest that the controls have so far been effective in achieving the objective of eliminating the offshore ringgit market'. Rejected as general controls with no separate legal rate.
- 15 February 1999 graduated exit levy, which replaced the 12-month holding rule and was later reduced and abolished in 2001: OP190 says 'The 12-month holding period rule for repatriation of portfolio capital was replaced with ... A graduated system of exit levy on repatriation of the principal of capital investments'. This is a tax-like measure with no separate rate and no legal offshore market, so it is excluded.
- November-December 2016 BNM action against offshore ringgit NDF plus 75% conversion of export proceeds: no separate rate. BNM's position, per its statement as reported in search results (bnm.gov.my returned 403 to direct fetch), is that 'ringgit remains as a non-internationalised currency, thus any offshore trading of ringgit such as ringgit non-deliverable forward (NDF) is not recognized.' The NDF is offshore and non-deliverable, not a legal market. Rejected.
- 1994 controls on non-residents: before the span (starts 1995-12).
- RR/IRR chronologies list no dual or parallel market for Malaysia after 1952: freely floating August 1997-30 September 1998, US-dollar peg 30 September 1998-June 2005, then moving band or managed float.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Malaysia entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Malaysia entry)
- IMF Occasional Paper 190 (Ariyoshi et al. 2000), Appendix 'Malaysia's Experience with the Use of Capital Controls': https://www.imf.org/external/pubs/ft/op/op190/pdf/appendix.pdf
- BNM 'Prohibiting Facilitation of NDF Related Transactions' (Nov 2016; 403 on direct fetch): https://www.bnm.gov.my/-/prohibiting-facilitation-of-ndf-related-transactions
- Bekaert-Harvey chronology, Malaysia: https://people.duke.edu/~charvey/Country_Risk/chronology/malaysia.htm

## PH (PHP Philippine peso)

- No separate-market month in the span.

Verifier's notes:

- No change: I agree with the empty list. All IRR dual or multiple-rate entries fall before the span: 'February 21, 1971–December 31, 1972 De facto crawling band/Dual Market' and 'From June 1984 to October there were multiple rates'. In span: 'March 1985–April, 1992 De facto crawling peg' through 'December 1999-December 2019 De facto crawling band'. The only parallel-market mention ('Parallel market premia peaked at 17% on July 1997') refers to the illegal market.
- Neither the 1986-1992 Central Bank registration and repatriation approvals nor the debt-to-equity conversion programme created a separate legal rate. Rejections upheld. No missed episode found.

Considered and rejected by the researcher:

- June-October 1984 multiple-rate structure, before the span (1986-02). IRR: 'From June 1984 to October there were multiple rates.' Bekaert-Harvey: '840606 Exchange rate system revised. Multiple rate structure created.' and '841010 Multiple rate structure abolished. Effective exchange rate determined by market forces with periodic Central Bank intervention.'
- 1986-1992 restrictions on repatriation of foreign investment (Central Bank registration and approval) until 1992. Bekaert-Harvey: '920103 Authorized banks were permitted to sell foreign exchange for repatriation of all types of investments without prior approval from the Central Bank' and '9208 The government lifted all foreign exchange restrictions allowing foreign investors to freely repatriate their capital.' These were general controls with no separate legal rate.
- Debt-to-equity conversion programme (Executive Order 32 of 24 July 1986; CB Circular 1111 of 4 August 1986): an optional debt-conversion scheme with conversion fees, not a separate exchange market through which non-residents' capital had to be settled (https://www.lawphil.net/executive/execord/eo1986/eo_32_1986.html).
- Illegal black market ('Binondo') and the RR/IRR note 'Parallel market premia peaked at 17% on July 1997': illegal, so excluded.
- Offshore PHP NDF market: non-deliverable and offshore, not a legal settlement market. Rejected.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Philippines entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Philippines: 'March 1985-April, 1992 De facto crawling peg' ... 'December 1999-December 2019 De facto crawling band')
- Bekaert-Harvey chronology, Philippines: https://people.duke.edu/~charvey/Country_Risk/chronology/philippines.htm
- Executive Order No. 32 (1986), debt-to-equity conversion: https://www.lawphil.net/executive/execord/eo1986/eo_32_1986.html

## TH (THB Thai baht)

- **2006-12 to 2008-03**: Legally segmented onshore/offshore ('two-tier') baht market created by the 30% unremunerated reserve requirement (URR) on non-residents' inflows. This counts under the rule's URR exception.
  - Source: https://www.fx-markets.com/foreign-exchange/trading/1547154/baht-convergence-limited
  - "Trading in USD/THB moved onshore last Monday (March 3), when the Bank of Thailand lifted its unremunerated reserve requirement (URR). The URR was introduced in December 2006 ... This led to a two-tier market, as the offshore market was unable to access onshore liquidity. At times this caused offshore and onshore rates to diverge as much as 10%."

Verifier's notes:

- Period 2006-12 to 2008-03 confirmed, dates unchanged. I could not fetch the fx-markets page directly (script error), but search snippets reproduce the quoted sentences.
- Start month verified and the earlier-start hypothesis refuted. I extracted the text of the Taiwan CBC paper (https://www.cbc.gov.tw/tw/public/Attachment/8318197171.pdf). It says that from the start of 2006 to 18 December 2006 the onshore and offshore baht rates had almost no gap ('2006 年底之前，兩者幾無差距'). It dates the split to the URR: '自 2006 年 12 月 18 日開始實施不計息的準備金提存制度後，因投機者無法自境內市場取得泰銖，因此漸漸形成境內與境外泰銖匯率分流的雙軌市場'. So the September/October 2003 NRBA and credit limits did not create a separate rate, and that rejection is upheld. Gyntelberg et al. (BIS/BoT) date the URR to 'Tuesday, 19 December 2006'.
- End month verified. Kasikorn Research (https://www.kasikornresearch.com/en/analysis/k-econ/financial/Pages/14106.aspx): 'late in the afternoon of February 29, 2008, the Bank of Thailand announced' that 'the 30-percent reserve rules imposed on short-term capital inflows would be lifted, effective March 3, 2008.' Gyntelberg et al. give both '2 March 2008' and 'the lifting of the URR system on 3 March 2008'. The regime was in force on 1-2 March, so March 2008 is the last month. A companion fx-markets article ('Bank of Thailand lifts capital controls') reports that the announcement narrowed the spread on the prospect of 'a return to a one-tier market'. I found no source documenting a legal two-tier rate after March 2008; the remaining BoT limits on non-resident baht liquidity are quantitative controls. Alternative if the announcement date is used instead of the effective date: 2008-02.
- Not counted, out of span: the May 1997 to January 1998 two-tier market (span starts 2000-06). Rejection upheld. IRR has no dual tag for Thailand after 1963 and does not flag the 2006-08 URR. The episode qualifies only through the rule's explicit URR exception.

Considered and rejected by the researcher:

- May 1997-January 1998 'two-tier' market: the BoT asked banks to limit baht lending to non-residents, and from June 1997 non-residents' stock-sale proceeds had to be converted at the onshore rate; it was replaced on 30 January 1998 by the 50-million-baht guideline. This is outside the span (2000-06), so excluded. ISEAS: 'Introduction of the so-called "two-tier" market measure. With this measure, the BOT asked for cooperation from domestic financial institutions to limit baht lending to non-residents.' Bekaert-Harvey 9801: 'Creation of two-tier baht exchange market (domestic and offshore). Decision to dismantle currency controls was made on January 30.'
- September/October 2003 measures restricting non-residents' access to baht funding (50-million-baht credit ceiling; limits on NRBA balances): general quantitative controls. No source dates a separate onshore/offshore rate to them, while FX Week and Taiwan CBC date the two-tier market to the December 2006 URR. IMF CR 08/194: 'In September/October 2003, the BOT restricted nonresidents' access to baht funding. A credit ceiling was set at B 50 million for lending unrelated to a verifiable business transaction.' Rejected.
- Post-2008 BoT 'Measures to Prevent THB Speculation': caps on THB liquidity to non-residents (200 million baht without underlying), 10 million baht cap on borrowing from non-residents, 200 million baht end-of-day cap on NRBA/NRBS, and 'Onshore FIs are not allowed to undertake NDF transactions against THB with NRs.' These are quantitative limits with no legal separate rate (https://www.bot.or.th/en/our-roles/financial-markets/foreign-exchange-regulations/measures-prevent-thb-speculation.html). Rejected.
- Offshore THB NDF market: non-deliverable offshore trading, not a settlement market for non-resident capital. Rejected outside the URR window.
- RR (2002) and IRR (2021) chronologies show no dual market after 1963. Thailand is 'October 1999-December 2019 De facto moving band', and they do not flag the 2006-08 URR episode.

Sources the researcher checked:

- Reinhart (2002) country histories: https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf (Thailand entry)
- Ilzetzki-Reinhart-Rogoff chronologies 2021: https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf (Thailand entry)
- FX Week / fx-markets 'Baht convergence limited' (10 Mar 2008): https://www.fx-markets.com/foreign-exchange/trading/1547154/baht-convergence-limited
- Central Bank of the Republic of China (Taiwan), 國際金融參考資料 第五十三輯, 廖俊男 '近期泰國實施資本管制措施及其對金融市場之影響': https://www.cbc.gov.tw/tw/public/Attachment/8318197171.pdf
- Bank of Tokyo-Mitsubishi UFJ AREA Report 158 (Mar 2008): https://www.bk.mufg.jp/report/aseantopics/ARS158.pdf
- Gyntelberg, Loretan, Subhanij, Chan (Sept 2008), 'Capital flows, portfolio balance effects, and foreign exchange returns: The case of Thailand': https://www.aof.org.hk/uploads/conference_detail/504/con_paper_0_493_session-3-3_portfolio-balance-effects_4sep08.pdf
- Jongwanich (2017), Capital Mobility in Asia, Appendix 2 (ISEAS): https://bookshop.iseas.edu.sg/component/get/19535
- IMF Country Report 08/194, Thailand: Selected Issues (June 2008): https://www.imf.org/external/pubs/ft/scr/2008/cr08194.pdf
- Sangsubhan (2008), ADBI Discussion Paper 95 'Managing Capital Flows: The Case of Thailand': https://www.adb.org/sites/default/files/publication/156734/adbi-dp95.pdf
- ANZ Thailand Update 20 Dec 2006: https://www.anz.com/documents/economics/FalloutfromThailandscapitalcontrols-20Dec06.pdf
- Bank of Thailand, Measures to Prevent THB Speculation: https://www.bot.or.th/en/our-roles/financial-markets/foreign-exchange-regulations/measures-prevent-thb-speculation.html
- Bekaert-Harvey chronology, Thailand: https://people.duke.edu/~charvey/Country_Risk/chronology/thailand.htm
- BIS Papers 44 Thailand chapter (https://www.bis.org/publ/bppdf/bispap44w.pdf) and BoT governor speeches on bis.org: could not be read (bot-check); the '3 March 2008' lifting date was seen only in search snippets
