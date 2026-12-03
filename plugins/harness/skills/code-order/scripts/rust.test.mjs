// node --test plugins/harness/skills/code-order/scripts/rust.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { reorder, testProblems } from './rust.mjs';

const src = (lines) => lines.join('\n') + '\n';

test('mod, use groups, const, then each type with its impls and helper fns, tests last', () => {
  const input = src([
    '//! doc',
    'use crate::a::A;',
    'use serde::Deserialize;',
    'use std::fmt;',
    'mod inner;',
    '',
    '#[cfg(test)]',
    'mod tests {',
    '    fn x() {}',
    '}',
    '',
    'fn helper() -> u8 { leaf() }',
    '',
    'fn leaf() -> u8 { 1 }',
    '',
    '/// a type',
    'pub struct Foo;',
    '',
    'const N: usize = 3; // trailing note',
    '',
    'impl fmt::Display for Foo { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { Ok(()) } }',
    '',
    'impl Foo { fn n(&self) -> u8 { helper() } }',
    '',
    'pub use inner::Bar;',
  ]);
  assert.equal(reorder(input), src([
    '//! doc',
    '',
    'mod inner;',
    '',
    'use std::fmt;',
    '',
    'use serde::Deserialize;',
    '',
    'use crate::a::A;',
    '',
    'pub use inner::Bar;',
    '',
    'const N: usize = 3; // trailing note',
    '',
    '/// a type',
    'pub struct Foo;',
    '',
    'impl Foo { fn n(&self) -> u8 { helper() } }',
    '',
    'impl fmt::Display for Foo { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { Ok(()) } }',
    '',
    'fn helper() -> u8 { leaf() }',
    '',
    'fn leaf() -> u8 { 1 }',
    '',
    '#[cfg(test)]',
    'mod tests {',
    '    fn x() {}',
    '}',
  ]));
});

test('already ordered file is left alone (idempotent)', () => {
  const input = src(['mod a;', '', 'use crate::x;', '', 'struct S;', '', 'impl S {}']);
  assert.equal(reorder(input), null);
  const once = reorder(src(['impl S {}', 'struct S;']));
  assert.equal(reorder(once), null);
});

test('braces inside strings, chars, raw strings, comments and lifetimes do not split items', () => {
  const input = src([
    "impl<'a> W<'a> { fn f(&self) -> char { let _ = r#\"}\"#; let _ = \"{\"; /* } */ '}' } }",
    "struct W<'a>(&'a str);",
    'const C: [u8; 2] = [b\'{\', b\'}\'];',
  ]);
  const out = reorder(input);
  assert.ok(out.startsWith('const C'));
  assert.ok(out.indexOf("struct W<'a>") < out.indexOf("impl<'a> W<'a>"));
});

test('impl of an external type groups by that type; trait impl of a local trait follows the trait', () => {
  const out = reorder(src(['impl Show for u8 {}', 'impl Client for Store {}', 'trait Show {}']));
  assert.equal(out, src(['impl Client for Store {}', '', 'trait Show {}', '', 'impl Show for u8 {}']));
});

test('unknown top-level syntax is refused, not guessed', () => {
  assert.throws(() => reorder('struct A;\n???\n'));
});

test('a comment followed by a blank line heads a section: it stays, items are ordered within it', () => {
  const input = src([
    '// file note',
    '',
    'use crate::x;',
    '',
    '// ---------- carriers ----------',
    '',
    'fn carriers() {}',
    '',
    'struct CarrierQuery;',
    '',
    '// ---------- devices ----------',
    '',
    'fn devices() {}',
    '',
    '/// device body',
    'struct DeviceBody;',
  ]);
  assert.equal(reorder(input), src([
    '// file note',
    '',
    'use crate::x;',
    '',
    '// ---------- carriers ----------',
    '',
    'struct CarrierQuery;',
    '',
    'fn carriers() {}',
    '',
    '// ---------- devices ----------',
    '',
    '/// device body',
    'struct DeviceBody;',
    '',
    'fn devices() {}',
  ]));
  // a comment directly above an item (no blank line) still moves with it
  assert.equal(reorder(src(['// note', 'fn f() {}', '', 'struct S;'])), src(['struct S;', '', '// note', 'fn f() {}']));
});

test('a file comment before the first item stays on top', () => {
  assert.equal(reorder(src(['// about this file', '', 'fn f() {}', '', 'use crate::x;'])), src(['// about this file', '', 'use crate::x;', '', 'fn f() {}']));
});

test('a use of a macro defined in the file follows that macro (textual scope)', () => {
  const input = src([
    'use std::fmt;',
    '',
    'pub struct Unknown;',
    '',
    'macro_rules! string_enum {',
    '    () => {};',
    '}',
    '',
    'pub(crate) use string_enum;',
  ]);
  assert.equal(reorder(input), src([
    'use std::fmt;',
    '',
    'macro_rules! string_enum {',
    '    () => {};',
    '}',
    '',
    'pub(crate) use string_enum;',
    '',
    'pub struct Unknown;',
  ]));
  // already in that order: left alone
  assert.equal(reorder(src(['macro_rules! m {', '    () => {};', '}', '', 'pub(crate) use m;'])), null);
});

test('a macro written above a mod declaration stays above the mods; later macros follow the uses', () => {
  const input = src(['macro_rules! early { () => {}; }', '', 'mod a;', '', 'use crate::x;', '', 'fn f() {}', '', 'macro_rules! late { () => {}; }']);
  assert.equal(reorder(input), src(['macro_rules! early { () => {}; }', '', 'mod a;', '', 'use crate::x;', '', 'macro_rules! late { () => {}; }', '', 'fn f() {}']));
});

test('a macro call that declares one type heads that type block, so its impl stays next to it', () => {
  const input = src([
    'string_enum! {',
    '    /// kind',
    '    pub enum Provider { Aligo = "ALIGO" }',
    '}',
    '',
    'impl Provider {}',
    '',
    'string_enum! {',
    '    pub enum MessageType { Sms = "SMS" }',
    '}',
    '',
    'impl MessageType {}',
  ]);
  assert.equal(reorder(input), null);
  // the impl written before its macro call moves after it; a call declaring no single type stays with the consts
  assert.equal(
    reorder(src(['impl Kind {}', '', 'lazy! { static ref X: u8 = 1; }', '', 'string_enum! { pub enum Kind { A = "A" } }'])),
    src(['lazy! { static ref X: u8 = 1; }', '', 'string_enum! { pub enum Kind { A = "A" } }', '', 'impl Kind {}']),
  );
});

test('CRLF files stay CRLF', () => {
  assert.equal(reorder('impl S {}\r\nstruct S;\r\n'), 'struct S;\r\n\r\nimpl S {}\r\n');
});

test('an out-of-line `#[cfg(test)] mod tests;` goes last like the inline one', () => {
  assert.equal(
    reorder(src(['mod a;', '', '#[cfg(test)]', 'mod tests;', '', 'use crate::x;', '', 'fn f() {}'])),
    src(['mod a;', '', 'use crate::x;', '', 'fn f() {}', '', '#[cfg(test)]', 'mod tests;']),
  );
});

test('one `#[cfg(test)] mod tests` per file passes; nested cfg(test) inside it is fine', () => {
  assert.deepEqual(testProblems(src(['fn f() {}', '', '#[cfg(test)]', 'mod tests {', '    #[cfg(test)]', '    fn g() {}', '}'])), []);
  assert.deepEqual(testProblems(src(['fn f() {}', '', '#[cfg(test)]', 'mod tests;'])), []);
  // cfg(not(test)) and cfg(any(test, feature = ..)) are compiled outside tests: not test-only
  assert.deepEqual(testProblems(src(['#[cfg(not(test))]', 'fn f() {}', '', '#[cfg(any(test, feature = "testing"))]', 'pub fn fake() {}'])), []);
});

test('a second test module, a differently named one, and test-only items among production code are reported', () => {
  const problems = testProblems(src([
    'struct S;',
    '',
    'impl S {',
    '    #[cfg(test)]',
    '    fn for_test() -> Self { S }',
    '}',
    '',
    '#[cfg(test)]',
    'impl S { fn getter(&self) {} }',
    '',
    '#[cfg(all(test, feature = "x"))]',
    'fn helper() {}',
    '',
    '#[cfg(test)]',
    'mod contract_tests {}',
    '',
    '#[cfg(test)]',
    'mod tests {}',
    '',
    '#[cfg(test)]',
    'mod tests_more {}',
  ]));
  assert.deepEqual(problems.map((p) => p.line), [4, 8, 11, 14, 20]);
  assert.match(problems[0].message, /outside `mod tests`/);
  assert.match(problems[3].message, /named `tests`/);
});

test('a file with two `mod tests` blocks (e.g. under different cfgs) reports the second', () => {
  const problems = testProblems(src(['#[cfg(test)]', 'mod tests {}', '', '#[cfg(test)]', 'mod tests {}']));
  assert.deepEqual(problems.map((p) => p.line), [4]);
  assert.match(problems[0].message, /one `#\[cfg\(test\)\]` module/);
});
