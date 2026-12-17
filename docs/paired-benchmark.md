# Comparing two benchmark runs

Use a common, ordered manifest that identifies each case, its group, and
domain. Select one case per group **before** seeing either arm. Group
solutions or positions likely to be dependent, such as transpositions,
variants of the same study, or prompts with reusable answers. Do not
treat these as independent merely because they have different IDs.
Record the eligible population, how sampled groups were picked, and the
endpoint before execution; the library cannot attest any of those facts.

```js
import {lockPairManifest,lockPairArm,compareBenchmarkPairs} from './src/paired-benchmark.mjs';

const manifest=lockPairManifest({
  cases:[{id:'holdout-17',group:'independent-group-17',domain:'calculation'}],
  provenance:'public', independentGroups:false, source:'Published reproducibility example'
});
const conditions={
  model:'example-model',modelRevision:'fixture-v1',harness:'fixture-harness-v1',
  promptVersion:'briefing-v1',representation:'FEN',assistance:'unassisted',
  toolPolicy:'no tools',inferenceBudget:'fixed preset',timeLimitMs:5000,skill:'not loaded'
};
const armA=lockPairArm({manifest,conditions,
  attempts:[{id:'holdout-17',status:'passed'}]});
const armB=lockPairArm({manifest,conditions:{...conditions,modelRevision:'fixture-v2'},
  attempts:[{id:'holdout-17',status:'illegal'}]});
console.log(compareBenchmarkPairs({manifest,armA,armB,comparison:{vary:'model'}}));
```

Use already-graded attempts. Manifest and arm digests check exact content
and order; they are not signatures, do not protect against intentional
rewriting, and do not prove the named models or conditions actually ran.
Keep grading keys outside the execution environment for the tested arms.

The varying factor is declared once: `model` allows model and revision;
`assistance` allows assistance and tool policy; `representation`,
`inferenceBudget`, and `skill` each allow only their own field. All
nonvaried conditions must be known and equal. If more than one changes,
run or declare a suitable factorial design separately rather than
attributing any difference to a single factor.

## Outcomes

The primary endpoint is pass on **all assigned pairs**. Illegal,
malformed, incorrect, timed-out, errored, and missing are distinct
status counts, all nonpasses. The paired summary displays both pass,
A-only pass, B-only pass, and both nonpass. The effect is B minus A:
`(B-only − A-only) / assigned pairs`. The submitted-pair sensitivity
excludes pairs with a missing response, not timeouts or illegal moves;
it exposes changes driven by missingness and is not a replacement result.
Domain stratification is descriptive, with no per-domain p-values.

Public, synthetic, unknown-provenance, smaller-than-20, non-independent,
and missing-attempt designs suppress inferential fields. The minimum is
a reporting guard, not a power calculation or evidence of representativeness.
These design constraints are operator declarations, not verified
independence or protection against overfitting.

For eligible designs, the paired binary test is exact two-sided McNemar.
Under the null, conditional on the count of discordant pairs, either
arm owns a discordant success with probability 1/2. Double the smaller
binomial tail and cap it at 1. The test is conservative and a non-small
p-value does not establish equivalence.

A conservative 95% interval separates the discordance probability
`q=P(A-only or B-only)` from `r=P(B-only | discordant)`. Obtain two 97.5%
Clopper–Pearson intervals; by Bonferroni they jointly cover at least 95%
under independent, comparable sampled pairs, without requiring mutual
independence of the estimates. Take the envelope of `q(2r−1)` over the
rectangle. With zero discordance use `r∈[0,1]`, so complete observed
agreement does not falsely imply uncertainty is zero. Report the interval
with counts and scope, not as Elo or a population-wide model ranking.

Primary references: [Fagerland, Lydersen and Laake, 2013, paired binary McNemar](https://doi.org/10.1186/1471-2288-13-91)
and [Clopper and Pearson, exact binomial limits](https://doi.org/10.1093/biomet/26.4.404).
The release tests (`node --test test/paired-benchmark.test.mjs`) use
numeric controls, provenance and attrition controls, and tampering or
condition-drift checks. They do not measure any model or chess-player skill.
