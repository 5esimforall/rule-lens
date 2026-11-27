import test from "node:test";
import assert from "node:assert/strict";
import {explainRoll} from "../module/scripts/rolls.mjs";

class Die {
  constructor(data) { Object.assign(this, data); }
  static DENOMINATION = "d";
}

class Coin {
  constructor(data) { Object.assign(this, data); }
  static DENOMINATION = "c";
  getResultLabel(r) { return r.result === 1 ? "H" : "T"; }
}

class FateDie {
  constructor(data) { Object.assign(this, data); }
  static DENOMINATION = "f";
  getResultLabel(r) { return ({"-1": "-", 0: "&nbsp;", 1: "+"})[r.result]; }
}

class NumericTerm {
  constructor(data) { Object.assign(this, data); }
}

class OperatorTerm {
  constructor(data) { Object.assign(this, data); }
}

class ParentheticalTerm {
  constructor(data) { Object.assign(this, data); }
}

class PoolTerm {
  constructor(data) { Object.assign(this, data); }
}

class FunctionTerm {
  constructor(data) { Object.assign(this, data); }
}

test("explainRoll decomposes flat Die modifiers, Coin, FateDie, NumericTerm, OperatorTerm, and flags", () => {
  const msg = {
    id: "msg-1",
    flags: {
      dnd5e: {roll: {type: "attack"}},
      "midi-qol": {advantage: true}
    },
    rolls: [
      {
        formula: "2d20kh + 2dc + 2df + 5",
        total: 25,
        isDeterministic: false,
        options: {advantageMode: 1, critical: 20},
        terms: [
          new Die({
            number: 2,
            faces: 20,
            modifiers: ["kh", "r1", "x20"],
            method: "digital",
            expression: "2d20kh",
            total: 18,
            options: {flavor: "Attack"},
            results: [
              {result: 1, active: false, rerolled: true},
              {result: 4, active: false, discarded: true},
              {result: 18, active: true, success: true, exploded: true, count: 1}
            ]
          }),
          new OperatorTerm({operator: "+"}),
          new Coin({
            number: 2,
            faces: 2,
            expression: "2dc",
            total: 1,
            results: [{result: 1, active: true}, {result: 0, active: false, discarded: true}]
          }),
          new OperatorTerm({operator: "+"}),
          new FateDie({
            number: 2,
            faces: 3,
            expression: "2df",
            total: 1,
            results: [{result: 1, active: true, success: true}, {result: 0, active: true}, {result: -1, active: false, failure: true}]
          }),
          new OperatorTerm({operator: "+"}),
          new NumericTerm({number: 5, options: {flavor: "Proficiency"}})
        ]
      }
    ]
  };

  const out = explainRoll(msg, 0);
  assert.equal(out.kind, "roll");
  assert.equal(out.messageId, "msg-1");
  assert.equal(out.rollIndex, 0);
  assert.equal(out.rollCount, 1);
  assert.equal(out.formula, "2d20kh + 2dc + 2df + 5");
  assert.equal(out.total, 25);
  assert.equal(out.isDeterministic, false);
  assert.deepEqual(out.rollOptions, {advantageMode: 1, critical: 20});
  assert.deepEqual(out.flagScopes, ["dnd5e", "midi-qol"]);

  assert.equal(out.nodes.length, 7);
  const d20 = out.nodes[0];
  assert.equal(d20.kind, "dice");
  assert.equal(d20.flavor, "Attack");
  assert.equal(d20.method, "digital");
  assert.deepEqual(d20.modifiers, ["kh", "r1", "x20"]);
  assert.deepEqual(d20.results[0], {
    index: 0, value: 1, label: "1",
    active: false, discarded: false, rerolled: true, exploded: false, success: false, failure: false
  });
  assert.equal(d20.results[1].discarded, true);
  assert.equal(d20.results[2].exploded, true);
  assert.equal(d20.results[2].success, true);
  assert.equal(d20.results[2].count, 1);

  const coin = out.nodes[2];
  assert.equal(coin.denomination, "c");
  assert.deepEqual(coin.results.map(r => r.label), ["H", "T"]);

  const fate = out.nodes[4];
  assert.equal(fate.denomination, "f");
  assert.deepEqual(fate.results.map(r => r.label), ["+", "0", "-"]);
  assert.equal(fate.results[2].failure, true);

  const bonus = out.nodes[6];
  assert.equal(bonus.kind, "numeric");
  assert.equal(bonus.number, 5);
  assert.equal(bonus.flavor, "Proficiency");
});

test("explainRoll recursively expands ParentheticalTerm, PoolTerm, FunctionTerm, and dynamic sub-Roll DiceTerm", () => {
  const msg = {
    id: "msg-2",
    flags: {},
    rolls: [
      {formula: "1d4", total: 3, isDeterministic: false, terms: [new Die({number: 1, faces: 4, total: 3, results: [{result: 3, active: true}]})]},
      {
        formula: "max((1d8 + 2), {2d6, 1d10}kh) + (1d4)d6",
        total: 17,
        isDeterministic: false,
        options: {},
        terms: [
          new FunctionTerm({
            fn: "max",
            terms: ["(1d8 + 2)", "{2d6, 1d10}kh"],
            result: 9,
            rolls: [
              {
                formula: "(1d8 + 2)",
                total: 9,
                terms: [
                  new ParentheticalTerm({
                    term: "1d8 + 2",
                    roll: {
                      formula: "1d8 + 2",
                      total: 9,
                      terms: [
                        new Die({number: 1, faces: 8, total: 7, results: [{result: 7, active: true}]}),
                        new OperatorTerm({operator: "+"}),
                        new NumericTerm({number: 2})
                      ]
                    }
                  })
                ]
              },
              {
                formula: "{2d6, 1d10}kh",
                total: 8,
                terms: [
                  new PoolTerm({
                    terms: ["2d6", "1d10"],
                    modifiers: ["kh"],
                    total: 8,
                    results: [
                      {result: 8, active: true},
                      {result: 4, active: false, discarded: true}
                    ],
                    rolls: [
                      {formula: "2d6", total: 8, terms: [new Die({number: 2, faces: 6, total: 8, results: [{result: 5, active: true}, {result: 3, active: true}]})]},
                      {formula: "1d10", total: 4, terms: [new Die({number: 1, faces: 10, total: 4, results: [{result: 4, active: true}]})]}
                    ]
                  })
                ]
              }
            ]
          }),
          new OperatorTerm({operator: "+"}),
          new Die({
            _number: {formula: "1d4", total: 2, terms: [new Die({number: 1, faces: 4, total: 2, results: [{result: 2, active: true}]})]},
            _faces: 6,
            number: 2,
            faces: 6,
            total: 8,
            results: [{result: 4, active: true}, {result: 4, active: true}]
          })
        ]
      }
    ]
  };

  const out = explainRoll(msg, 1);
  assert.equal(out.rollIndex, 1);
  assert.equal(out.rollCount, 2);
  assert.equal(out.nodes.length, 3);

  const fnNode = out.nodes[0];
  assert.equal(fnNode.kind, "function");
  assert.equal(fnNode.fn, "max");
  assert.equal(fnNode.total, 9);
  assert.equal(fnNode.rolls.length, 2);

  const parenNode = fnNode.rolls[0].nodes[0];
  assert.equal(parenNode.kind, "parenthetical");
  assert.equal(parenNode.roll.total, 9);
  assert.equal(parenNode.roll.nodes[0].kind, "dice");

  const poolNode = fnNode.rolls[1].nodes[0];
  assert.equal(poolNode.kind, "pool");
  assert.equal(poolNode.results[1].discarded, true);
  assert.equal(poolNode.rolls.length, 2);

  const dynamicDie = out.nodes[2];
  assert.equal(dynamicDie.kind, "dice");
  assert.equal(dynamicDie.number, 2);
  assert.equal(dynamicDie.subRolls.length, 1);
  assert.equal(dynamicDie.subRolls[0].formula, "1d4");
});
