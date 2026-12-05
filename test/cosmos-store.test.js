/* Copyright (c) 2019-2022 Richard Rodger and other contributors, MIT License */
'use strict'

const COSMOS_SDK = require('@azure/cosmos')

const assert = require('node:assert/strict')
const NodeTest = require('node:test')

const { describe, test, before } = NodeTest

const Seneca = require('seneca')
const Plugin = require('..')
const PluginValidator = require('seneca-plugin-validator')

const LegacyStoreTest = require('@seneca/store-test')

// for local dev
if (process.env.COSMOS_LOCAL_DEV) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = 0
}

// The tests run against a Cosmos DB account or emulator. The account endpoint
// and key come from test/local-env.js (see test/setup.sh), or, when
// SENECA_COSMOS_KEY is set, from the environment variables
// SENECA_COSMOS_ENDPOINT (default https://localhost:8081, set by npm test)
// and SENECA_COSMOS_KEY, which then win over the file. For the emulator, the
// key is its well-known account key, published in the emulator documentation.
// The vNext (Linux) emulator serves plain HTTP, for example on
// http://127.0.0.1:8081.
const COSMOS_ENV = {}
if (process.env.SENECA_COSMOS_KEY) {
  COSMOS_ENV['cosmos-account-endpoint'] =
    process.env.SENECA_COSMOS_ENDPOINT || 'https://localhost:8081'
  COSMOS_ENV['cosmos-account-key'] = process.env.SENECA_COSMOS_KEY
}
const LOCAL_ENV_FILE = __dirname + '/local-env.js'
const HAS_ACCOUNT =
  null != COSMOS_ENV['cosmos-account-key'] ||
  require('node:fs').existsSync(LOCAL_ENV_FILE)

function make_seneca(config) {
  config = Object.assign({ seneca: {}, plugin: {} }, config)
  return (
    Seneca(Object.assign({ legacy: false }, config.seneca))
      .test()
      .use('@seneca/entity', { mem_store: false })
      .use('@seneca/env', {
        // debug: true,
        file: [LOCAL_ENV_FILE + ';?'],
        process: { env: COSMOS_ENV },
        var: {
          // 'cosmos-connection-string': String,
          'cosmos-account-endpoint': String,
          'cosmos-account-key': String,
        },
      })
      /*
    // USE PROVIDER CONNECTION STRING
    .use('@seneca/provider', {
      provider: {
        cosmos: {
          keys: {
            connectionstring: { value: `$cosmos-connection-string` },
          }
        }
      }
    })
    */
      // USE PROVIDER ACCOUNT CREDENTIALS
      .use('@seneca/provider', {
        provider: {
          cosmos: {
            keys: {
              endpoint: { value: `$cosmos-account-endpoint` },
              key: { value: `$cosmos-account-key` },
            },
          },
        },
      })
      .use(
        '..',
        Object.assign(
          {
            sdk: () => COSMOS_SDK,
            cosmos: {
              // endpoint:
              //   process.env.SENECA_COSMOS_ENDPOINT || 'https://localhost:8081',
              // // see: https://learn.microsoft.com/en-us/azure/cosmos-db/emulator#authentication
              // // for default auth key
              // key: process.env.SENECA_COSMOS_KEY,
              // container: { create: false },
              database: {
                // create: false,
                config: {
                  id: 'db1',
                },
              },
            },
          },
          config.plugin
        )
      )
  )
}

/*
let containerConfig = {

  indexingPolicy: {
    includedPaths: [
      { path: "/*" },  // Index all paths
      // Add more specific paths if needed
    ],
    excludedPaths: [
      // Exclude paths if needed
    ]
  },
  
  partitionKey: {
    paths: [
      '/id',
    ],
    kind: 'MultiHash',
    version: 2
  }
}
*/

test('validate', PluginValidator(Plugin, module))

// Without an account (no SENECA_COSMOS_KEY and no test/local-env.js), only
// the validation above runs.
if (!HAS_ACCOUNT) {
  test(
    'cosmos: set SENECA_COSMOS_ENDPOINT and SENECA_COSMOS_KEY, or write test/local-env.js',
    { skip: true },
    () => {}
  )
  return
}

test('happy', async () => {
  const si = make_seneca()
  await si.ready()
  assert.ok(null != si.find_plugin('cosmos-store$1'))

  // double load works
  si.use('..')
  await si.ready()
  assert.ok(null != si.find_plugin('cosmos-store$2'))
})

test('no-dups', async () => {
  const si = make_seneca()
  await si.ready()
  si.quiet()

  let list = await si.entity('uniq01').list$()
  for (let item of list) {
    await item.remove$()
  }

  let a0 = await si.entity('uniq01').save$({ id$: 'a0', x: 1, d: Date.now() })
  assert.equal(a0.id, 'a0')

  try {
    let a0d = await si.entity('uniq01').save$({ id$: 'a0', x: 2 })
    // console.log(a0d)
  } catch (e) {
    // console.log(e)
    assert.ok(null != e)
  }

  list = await si.entity('uniq01').list$()
  // console.log(list)
  assert.equal(list.length, 1)
})

test('double sort', async () => {
  const plugin = {}

  const si = make_seneca({ plugin })
  await si.ready()

  let list = [
    { id$: 'q0', firstName: 'John', lastName: 'Doe', age: 30 },
    { id$: 'q1', firstName: 'Alice', lastName: 'Smith', age: 25 },
    { id$: 'q2', firstName: 'Bob', lastName: 'Johnson', age: 35 },
    { id$: 'q3', firstName: 'John', lastName: 'Smith', age: 28 },
    { id$: 'q4', firstName: 'Alice', lastName: 'Doe', age: 32 },
    { id$: 'q5', firstName: 'Bob', lastName: 'Doe', age: 22 },
  ]

  for (let item of list) {
    await si.entity('query03').save$(item)
  }

  list = await si
    .entity('query03')
    .list$({ sort$: { firstName: 1, lastName: -1 } })

  assert.deepEqual(
    list.map((e) => ({ firstName: e.firstName, lastName: e.lastName })),
    [
      {
        firstName: 'Alice',
        lastName: 'Smith',
      },
      {
        firstName: 'Alice',
        lastName: 'Doe',
      },
      {
        firstName: 'Bob',
        lastName: 'Johnson',
      },
      {
        firstName: 'Bob',
        lastName: 'Doe',
      },
      {
        firstName: 'John',
        lastName: 'Smith',
      },
      {
        firstName: 'John',
        lastName: 'Doe',
      },
    ]
  )

  // clear
  await si.entity('query03').remove$({ all$: true })
})

test('invalid-operators', async () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  si.quiet()
  await si.ready()

  let list = []
  let q = {}
  let err

  err = null
  q = { d: { notAValidOp$: 123 } }
  try {
    list = await si.entity('query01').list$(q)
  } catch (e) {
    err = e
  }
  assert.notEqual(err, null)
})

test('injection-fails', async () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  si.quiet()
  await si.ready()

  let q = {}
  let list = []

  let q_no_results = [
    { ip1: '*', is1: 1 },
    // '*' is actually a String
  ]

  let q_validation_error = [
    { 'd or 1': { $ne: 10 } }, // inject into Params
    { ip1: 'BB', 'is1 or 1': 1 }, // Syntax error
    { d: { $ne: '10 or 1 = 1' } },
    // { is1: '1 = 1' }, // will treat it as an actual String
  ]
  // await si.entity('query01').data$({id$: '_my', is1: '1 = 1'}).save$()

  // Try: string injection via container
  // Treated as query01 due to seneca-entity
  list = await si.entity("query01 query01.sk0 == 'a'").list$()
  assert.ok(Array.isArray(list))

  for (let q of q_validation_error) {
    let err = null
    try {
      list = await si.entity('query01').list$(q)
    } catch (e) {
      err = e
      list = null
    }

    assert.notEqual(err, null)
  }

  for (let q of q_no_results) {
    list = await si.entity('query01').list$(q)
    assert.equal(list.length, 0)
  }
})

test('export', async () => {
  const si = make_seneca()
  await si.ready()

  const get_client = si.export('cosmos-store$1/get_client')
  assert.ok(null != get_client())
})

test('store-core', async () => {
  const plugin = {}
  const si = make_seneca({ plugin })
  await testrun.store_core({ seneca: si, xlog: console.log })
})

test('store-load', async () => {
  const plugin = {}
  const si = make_seneca({ plugin })
  await testrun.store_load({ seneca: si, xlog: console.log })
})

test('store-save', async () => {
  const plugin = {
    entity: {
      'test/foo': {
        // for special handling
        fields: {
          d1: {
            type: 'date',
          },
        },
      },
    },
  }

  const si = make_seneca({ plugin })
  await testrun.store_save({ seneca: si, xlog: console.log })
})

test('custom-table', async () => {
  const plugin = {}
  const si = make_seneca({ plugin })
  let c0 = await si
    .entity('test/custom')
    .data$({ w: Date.now(), x: 1, y: 'a' })
    .save$()

  let c0o = await si.entity('test/custom').load$(c0.id)
  assert.equal(c0o.w, c0.w)

  let c0s = await si
    .entity('test/custom')
    .list$({ fields$: ['x'], x: 1, y: 'a' })
  // console.log(c0s)
  assert.ok(c0s.length > 0)
  assert.ok(null == c0s[0].w)

  let c0sA = await si.entity('test/custom').list$()
  // console.log(c0sA)
  assert.ok(c0sA.length > 0)

  let c0oA = await si.entity('test/custom').load$({ w: c0.w })
  // console.log(c0oA)
  // console.log(c0)
  assert.equal(c0oA.id, c0.id)

  let cl0 = await si.entity('test/custom').list$({ x: 1, y: 'a' })
  assert.ok(cl0.length > 0)

  let cl1 = await si.entity('test/custom').list$({ x: [1], y: 'a' })
  assert.ok(cl1.length > 0)
})

// The groups run after the tests above, as they did under lab, which ran
// the tests of a script before its describe blocks.

describe('special-query', () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  before(() => si.ready())

  let list = null

  test('clear', async () => {
    list = await si.entity('query01').list$()
    for (let item of list) {
      // console.log('REMOVE', list)
      await item.remove$({ id: item.id, sk0: item.sk0 })
    }
    list = await si.entity('query01').list$()
    assert.equal(list.length, 0)
  })

  test('generate items', async () => {
    list = [
      { id$: 'q0', sk0: 'a', ip0: 'A', ip1: 'AA', is1: 0, d: 10 },
      { id$: 'q1', sk0: 'a', ip0: 'B', ip1: 'AA', is1: 0, d: 10 },
      { id$: 'q2', sk0: 'b', ip0: 'B', ip1: 'AA', is1: 0, d: 10 },
      { id$: 'q3', sk0: 'c', ip0: 'C', ip1: 'AA', is1: 1, d: 10 },
      { id$: 'q4', sk0: 'c', ip0: 'C', ip1: 'AA', is1: 2, d: 10 },
      { id$: 'q5', sk0: 'c', ip0: 'C', ip1: 'BB', is1: 0, d: 10 },
    ]

    for (let item of list) {
      await si.entity('query01').data$(item).save$()
    }

    list = await si.entity('query01').list$()
    // console.log('ALL', list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), [
      'q0',
      'q1',
      'q2',
      'q3',
      'q4',
      'q5',
    ])
  })

  test('query', async () => {
    let q = { id: 'q0', sk0: 'a' }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0'])

    q = { id: 'q0', sk0: 'a', d: 10 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0'])

    q = { sk0: 'a' }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0', 'q1'])

    q = { sk0: 'a', d: 10 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0', 'q1'])

    q = { ip0: 'A' }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0'])

    q = { ip0: 'A', d: 10 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0'])

    q = { ip1: 'AA' }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), [
      'q0',
      'q1',
      'q2',
      'q3',
      'q4',
    ])

    q = { ip1: 'AA', d: 10 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), [
      'q0',
      'q1',
      'q2',
      'q3',
      'q4',
    ])

    q = { ip1: 'AA', is1: 0 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0', 'q1', 'q2'])

    q = { ip1: 'AA', is1: 0, d: 10 }
    list = await si.entity('query01').list$(q)
    // console.log('Q', q, list)
    assert.deepEqual(list.map((ent) => ent.id).sort(), ['q0', 'q1', 'q2'])
  })

  test('entity id exists', async () => {
    let foo0 = await si.entity('foo')
    await foo0.save$({ d: 12 })
    assert.ok(null != foo0.id, 'entity id exists')
  })
})

describe('simple-sort-query-test', () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  before(() => si.ready())

  let q = {}
  let list = []

  test('generate items', async () => {
    list = [
      { id$: 'q3', sk1: 'c', ip2: 'C', ip3: 'AA', is2: 1, d: 10, when: 0 },
      { id$: 'q0', sk1: 'a', ip2: 'A', ip3: 'AA', is2: 4, d: 10, when: 1 },
      { id$: 'q1', sk1: 'a', ip2: 'B', ip3: 'AA', is2: 9, d: 10, when: 2 },
      { id$: 'q2', sk1: 'b', ip2: 'B', ip3: 'AA', is2: 8, d: 10, when: 3 },
      { id$: 'q4', sk1: 'c', ip2: 'C', ip3: 'AA', is2: 7, d: 10, when: 4 },
      { id$: 'q5', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 6, d: 10, when: 5 },
      { id$: 'q7', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 3, d: 12, when: 6 },
      { id$: 'q6', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 2, d: 11, when: 7 },
      { id$: 'q8', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 5, d: 13, when: 8 },
    ]

    for (let item of list) {
      await si.entity('query02').save$(item)
    }
  })

  test('ASC sort$: 1', async () => {
    q = { sort$: { is2: 1 } }
    list = await si.entity('query02').list$(q)

    assert.deepEqual(
      list.map((e) => e.is2),
      Array(9)
        .fill()
        .map((v, i) => i + 1)
    )
  })

  test('reserved keyword as field name', async () => {
    q = { sort$: { when: 1 } }
    list = await si.entity('query02').list$({ sort$: { when: 1 } })

    assert.deepEqual(
      list.map((e) => e.when),
      Array(9)
        .fill()
        .map((v, i) => i)
    )
  })

  test('DESC sort$: -1', async () => {
    q = { sort$: { is2: -1 } }
    list = await si.entity('query02').list$(q)

    assert.deepEqual(
      list.map((e) => e.is2),
      Array(9)
        .fill()
        .map((v, i) => 9 - i)
    )
  })

  test('combine sort$, limit$', async () => {
    list = await si
      .entity('query02')
      .list$({ sort$: { is2: 1 }, limit$: 2, ip3: 'AA' })
    assert.deepEqual(
      list.map((e) => e.is2),
      [1, 4]
    )
  })

  test('clear', async () => {
    await si.entity('query02').remove$({ all$: true })
  })
})

describe('comparison-query-test', () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  before(() => si.ready())

  let q = {}
  let list = []

  test('generate items', async () => {
    q = {}
    list = await si.entity('query02').list$(q)

    for (let item of list) {
      // console.log('REMOVE', list)
      await item.remove$({ id: item.id, sk1: item.sk1 })
    }

    // generate items for cmpops test
    list = [
      { id$: 'q3', sk1: 'c', ip2: 'C', ip3: 'AA', is2: 1, d: 10 },
      { id$: 'q0', sk1: 'a', ip2: 'A', ip3: 'AA', is2: 0, d: 10 },
      { id$: 'q1', sk1: 'a', ip2: 'B', ip3: 'AA', is2: 0, d: 10 },
      { id$: 'q2', sk1: 'b', ip2: 'B', ip3: 'AA', is2: 0, d: 10 },
      { id$: 'q4', sk1: 'c', ip2: 'C', ip3: 'AA', is2: 2, d: 10 },
      { id$: 'q5', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 0, d: 10 },
      { id$: 'q7', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 3, d: 12 },
      { id$: 'q6', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 2, d: 11 },
      { id$: 'q8', sk1: 'c', ip2: 'C', ip3: 'BB', is2: 1, d: 13 },
    ]

    for (let item of list) {
      await si.entity('query02').save$(item)
    }
  })

  test('lt$', async () => {
    q = { ip3: 'AA', is2: { lt$: 1 } }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.is2),
      [0, 0, 0]
    )
  })

  test('eq$', async () => {
    q = { d: { eq$: 10 } }
    list = await si.entity('query02').list$(q)
    assert.equal(list.length, 6)
  })

  test('combine gt$, eq$, gte$', async () => {
    q = { d: { gt$: 10 }, ip3: 'BB', is2: { gte$: 0 } }
    list = await si.entity('query02').list$(q)
    assert.equal(list.length, 3)
  })

  test('DESC combine with sort$: -1', async () => {
    q = { d: { gte$: 10 }, ip3: 'BB', is2: { gte$: 0 }, sort$: { is2: -1 } }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.is2),
      [3, 2, 1, 0]
    )
  })

  test('ASC combine with sort$: 1', async () => {
    q = { d: { gte$: 10 }, ip3: 'BB', is2: { lte$: 3 }, sort$: { is2: 1 } }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.is2),
      [0, 1, 2, 3]
    )
  })

  test('more complicated tests', async () => {
    q = { d: { eq$: 10 }, sk1: { eq$: 'c' }, ip3: 'AA', is2: { lt$: 3 } }
    list = await si.entity('query02').list$(q)
    assert.equal(list.length, 2)

    q = {
      d: { gt$: 10, lt$: 13 },
      ip3: 'BB',
      is2: { lte$: 3 },
      sort$: { d: 1 },
    }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.d),
      [11, 12]
    )

    q = { sk1: { gt$: 'a', lt$: 'c' } }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.sk1),
      ['b']
    )

    q = { d: [{ lt$: 11, gt$: 9 }, { eq$: 11 }], sort$: { id: 1 } }
    list = await si.entity('query02').list$(q)
    assert.equal(list.length, 7)

    q = { d: { ne$: 10 }, sort$: { d: 1 } }
    list = await si.entity('query02').list$(q)
    assert.deepEqual(
      list.map((ent) => ent.d),
      [11, 12, 13]
    )
  })

  test('clear', async () => {
    await si.entity('query02').remove$({ all$: true })
  })
})

describe('legacy-store-test', () => {
  const plugin = {}

  const si = make_seneca({ plugin })

  before(() => si.ready())

  const si_merge = make_seneca({
    plugin: Object.assign({ merge: false }, plugin),
  })

  before(() => si_merge.ready())

  LegacyStoreTest.test.keyvalue(NodeTest, {
    seneca: si,
    senecaMerge: si_merge,
    script: NodeTest,
    ent0: 'ENT0',
  })

  LegacyStoreTest.basictest({
    seneca: si,
    senecaMerge: si_merge,
    script: NodeTest,
  })

  // TODO: fix implmentation
  // LegacyStoreTest.upserttest({
  //   seneca: si,
  //   script: NodeTest
  // })
})

const testrun = {
  store_core: async function (opts) {
    const seneca = opts.seneca
    const log = opts.log

    // S00010: Clear test/foo
    await seneca.entity('test/foo').remove$({ all$: true })
    let foolist = await seneca.entity('test/foo').list$()

    log && log('S00010', foolist)
    assert.equal(foolist.length, 0)

    // S00100: Load non-existent returns null.
    let foo0n = await seneca.entity('test/foo').load$('not-an-id')

    log && log('S00100', foo0n)
    assert.equal(foo0n, null)

    // S00200: Create unsaved entity
    let m0 = (Math.random() + '').substring(2)
    let foo0p = seneca.entity('test/foo').make$({
      m: m0,
      s: 's0',
      i: 0,
      b: true,
      o: { x: 1, y: null },
      a: [2, null],
      oc: { y: 3, z: { q: 4, u: ['a', 'b'], v: [{ w: 5 }] } },
      ac: [{ x: 6, y: 7 }, { x: 8, z: 9 }, { u: [{ a: 1 }] }],
    })

    log && log('S00200', foo0p)
    assert.ok(null != foo0p)
    assert.ok(null == foo0p.id)
    assert.deepEqual(foo0p.data$(false), {
      m: m0,
      s: 's0',
      i: 0,
      b: true,
      o: { x: 1, y: null },
      a: [2, null],
      oc: { y: 3, z: { q: 4, u: ['a', 'b'], v: [{ w: 5 }] } },
      ac: [{ x: 6, y: 7 }, { x: 8, z: 9 }, { u: [{ a: 1 }] }],
    })

    // S00300: Save entity; generates id
    let foo0 = await foo0p.save$()

    log && log('S00300', foo0)
    assert.ok(null != foo0)
    assert.equal(foo0p != foo0, true)
    assert.equal(typeof foo0.id, 'string')
    assert.notEqual(foo0.id, '')
    // code's include compared each listed field deeply: the object and
    // array fields get a deepEqual each.
    const foo0d = foo0.data$()
    assert.partialDeepStrictEqual(foo0d, { i: 0, m: m0, s: 's0', b: true })
    assert.deepEqual(foo0d.entity$, {
      base: 'test',
      name: 'foo',
      zone: undefined,
    })
    assert.deepEqual(foo0d.o, { x: 1, y: null })
    assert.deepEqual(foo0d.a, [2, null])
    assert.deepEqual(foo0d.oc, {
      y: 3,
      z: { q: 4, u: ['a', 'b'], v: [{ w: 5 }] },
    })
    assert.deepEqual(foo0d.ac, [
      { x: 6, y: 7 },
      { x: 8, z: 9 },
      { u: [{ a: 1 }] },
    ])

    assert.deepEqual(Object.keys(foo0.data$(false)).sort(), [
      'a',
      'ac',
      'b',
      'i',
      'id',
      'm',
      'o',
      'oc',
      's',
    ])

    // S00400: Load existing by id returns entity.
    let foo0o = await seneca.entity('test/foo').load$(foo0.id)

    log && log('S00400', foo0.id, foo0o)
    assert.ok(null != foo0o)
    assert.equal(foo0o != foo0, true)
    assert.deepEqual(foo0o.data$(), foo0.data$())

    // S00500: List by query
    let foolist0 = await seneca.entity('test/foo').list$({ m: m0 })

    log && log('S00500', m0, foolist0)
    assert.equal(foolist0.length, 1)
    assert.deepEqual(foolist0[0].data$(), foo0o.data$())

    // S00600: Remove by id
    let foo0ro = await seneca.entity('test/foo').remove$(foo0.id)

    log && log('S00600', foo0.id, foo0ro)
    assert.equal(foo0ro, null)

    // S00700: Load by removed id
    let foo0r = await seneca.entity('test/foo').load$(foo0.id)

    log && log('S00700', foo0.id, foo0r)
    assert.equal(foo0r, null)

    // S00800: List removed by query returns []
    let foolist0r = await seneca.entity('test/foo').list$({ m: m0 })

    log && log('S00800', m0, foolist0r)
    assert.equal(foolist0r.length, 0)
  },

  store_load: async function (opts) {
    const seneca = opts.seneca
    const log = opts.log

    // S01000: Load by field
    let m1 = (Math.random() + '').substring(2)
    let foo1 = await seneca
      .entity('test/foo')
      .make$({ m: m1, s: 's1', i: 1, b: true })
      .save$()
    let foo1o = await seneca.entity('test/foo').load$({ m: m1 })

    log && log('S01000', foo1, foo1o)
    assert.ok(null != foo1)
    assert.ok(null != foo1o)
    assert.deepEqual(foo1.data$(), foo1o.data$())

    // S01100: Load by two fields
    let foo1om = await seneca.entity('test/foo').load$({ m: m1, s: 's1' })

    log && log('S01100', foo1om)
    assert.ok(null != foo1om)
    assert.deepEqual(foo1.data$(), foo1om.data$())

    // S01200: Load with no fields finds nothing
    let foo1n = await seneca.entity('test/foo').load$({})

    log && log('S01200', foo1n)
    assert.equal(foo1n, null)
  },

  store_save: async function (opts) {
    const seneca = opts.seneca
    const log = opts.log

    // S10000: new entity: null saved, undefined ignored
    let m0 = (Math.random() + '').substring(2)
    let foo0 = await seneca
      .entity('test/foo')
      .make$({
        m: m0,
        s1: null,
        s2: undefined,
        b: true,
      })
      .save$()

    let foo0o = await seneca.entity('test/foo').load$(foo0.id)

    log && log('S10000', foo0, foo0o)
    assert.deepEqual(foo0o.data$(false), {
      id: foo0o.id,
      m: m0,
      s1: null,
      b: true,
    })

    // S10100: existing entity: null saved, undefined ignored
    let m1 = (Math.random() + '').substring(2)
    let foo1 = await seneca
      .entity('test/foo')
      .make$({
        m: m1,
        s1: 's1~' + m1,
        s2: 's2~' + m1,
      })
      .save$()
    let foo1o = await seneca.entity('test/foo').load$(foo1.id)
    foo1o.s1 = null
    foo1o.s2 = undefined
    let foo1o2 = await foo1o.save$()

    log && log('S10100', foo1, foo1o, foo1o2)
    assert.deepEqual(foo1o2.data$(false), {
      id: foo1o.id,
      m: m1,
      s1: null,
      s2: 's2~' + m1,
    })

    // S10200: new item, edge cases: empty string, Date
    let m2 = (Math.random() + '').substring(2)
    let d1 = new Date()
    let foo2 = await seneca
      .entity('test/foo')
      .make$({
        m: m2,
        s1: '',
        d1: d1,
      })
      .save$()

    log && log('S10200', foo2)
    assert.partialDeepStrictEqual(foo2.data$(false), {
      id: foo2.id,
      m: m2,
      s1: '',
    })

    assert.equal(foo2.d1.toISOString(), d1.toISOString())
    assert.deepEqual(foo2.fields$(), ['m', 's1', 'd1', 'id'])

    // S10205: existing item, edge cases: empty string, Date
    let d1a = new Date()
    foo2.d1 = d1a
    let foo2o = await foo2.save$()

    log && log('S10205', foo2)
    assert.partialDeepStrictEqual(foo2o.data$(false), {
      id: foo2.id,
      m: m2,
      s1: '',
    })
    assert.equal(foo2o.d1.toISOString(), d1a.toISOString())
    assert.deepEqual(foo2o.fields$(), ['m', 's1', 'd1', 'id'])
  },
}
