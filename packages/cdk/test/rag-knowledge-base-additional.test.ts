import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import {
  BUNDLING_STACKS,
  DISABLE_ASSET_STAGING_CONTEXT,
} from 'aws-cdk-lib/cx-api';
import {
  processedStackInputSchema,
  stackInputSchema,
} from '../lib/stack-input';
import { createStacks } from '../lib/create-stacks';
import { stackInput } from './stack-input.fixture';

type Resource = { Type: string; Properties?: Record<string, unknown> };
type Entry = NonNullable<
  (typeof stackInput)['ragKnowledgeBaseAdditional']
>[number];

const LAWS: Entry = {
  key: 'laws',
  label: 'Laws',
  description: 'l',
  id: 'KBEXIST01',
};
const HR: Entry = { key: 'hr', label: 'HR', description: 'h' };
const TEAM: Entry = { key: 'team', label: 'Team', description: 't' };
const ADDITIONAL = [LAWS, TEAM];

const synth = (input: Partial<typeof stackInput>) => {
  const app = new cdk.App({
    context: {
      [BUNDLING_STACKS]: [],
      [DISABLE_ASSET_STAGING_CONTEXT]: true,
    },
  });
  const stacks = createStacks(
    app,
    processedStackInputSchema.parse({
      ...stackInput,
      agentBuilderEnabled: true,
      ragKnowledgeBaseEnabled: true,
      ...input,
    })
  );
  const additional = Object.fromEntries(
    stacks.additionalRagKnowledgeBaseStacks.map((s) => [
      s.stackName,
      Template.fromStack(s).toJSON(),
    ])
  );
  return {
    stacks,
    names: app.node.children
      .filter((c): c is cdk.Stack => c instanceof cdk.Stack)
      .map((s) => s.stackName),
    main: Template.fromStack(stacks.generativeAiUseCasesStack).toJSON(),
    primary: Template.fromStack(stacks.ragKnowledgeBaseStack!).toJSON(),
    additional,
  };
};

const resources = (template: Record<string, unknown>) =>
  Object.values(template.Resources as Record<string, Resource>);

const types = (template: Record<string, unknown>) =>
  resources(template).map((r) => r.Type);

// Lambda functions whose environment has the variable
const functionsWithEnv = (template: Record<string, unknown>, name: string) =>
  resources(template).filter(
    (r) =>
      r.Type === 'AWS::Lambda::Function' &&
      (r.Properties?.Environment as { Variables?: Record<string, unknown> })
        ?.Variables?.[name] !== undefined
  );

const rawEnv = (fn: Resource, name: string): unknown =>
  (fn.Properties?.Environment as { Variables: Record<string, unknown> })
    .Variables[name];

const envValue = (fn: Resource, name: string) =>
  JSON.stringify(rawEnv(fn, name));

// A JSON variable with the values of other stacks in it, read with each
// value as the name of its export
const resolvedJson = (value: unknown): unknown => {
  if (typeof value === 'string') return JSON.parse(value);
  const [, parts] = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'];
  return JSON.parse(
    parts
      .map((part) =>
        typeof part === 'string'
          ? part
          : `import:${(part as { 'Fn::ImportValue': string })['Fn::ImportValue']}`
      )
      .join('')
  );
};

// The knowledge base each key names, as the RAG chat and agents get it
const knowledgeBaseIdsByKey = (main: Record<string, unknown>) => {
  const [fn] = functionsWithEnv(main, 'KNOWLEDGE_BASE_ADDITIONAL');
  return Object.fromEntries(
    (
      resolvedJson(rawEnv(fn, 'KNOWLEDGE_BASE_ADDITIONAL')) as {
        key: string;
        knowledgeBaseId: string;
        storageType: string;
      }[]
    ).map((kb) => [kb.key, { id: kb.knowledgeBaseId, type: kb.storageType }])
  );
};

const nameOf = (template: Record<string, unknown>, type: string) =>
  resources(template).find((r) => r.Type === type)?.Properties?.Name;

describe('additional knowledge bases (ragKnowledgeBaseAdditional)', () => {
  const base = synth({ env: 'crew' });
  const withAdditional = synth({
    env: 'crew',
    ragKnowledgeBaseAdditional: ADDITIONAL,
  });

  test('without them, nothing is added', () => {
    expect(base.stacks.additionalRagKnowledgeBaseStacks).toHaveLength(0);
    expect(base.names.some((n) => n.includes('Additional'))).toBe(false);
    const text = JSON.stringify(base.main);
    expect(text).not.toContain('KNOWLEDGE_BASE_ADDITIONAL');
    expect(text).not.toContain('documentSearchKnowledgeBases');
    expect(Object.keys(base.main.Outputs)).not.toContain(
      'RagKnowledgeBaseAdditional'
    );
  });

  test('an entry without an id creates a knowledge base named after its key, without the sample documents', () => {
    expect(Object.keys(withAdditional.additional)).toEqual([
      'RagKnowledgeBaseStackAdditionalTeamcrew',
    ]);
    const created =
      withAdditional.additional['RagKnowledgeBaseStackAdditionalTeamcrew'];
    const createdTypes = types(created);
    expect(createdTypes).toEqual(
      expect.arrayContaining([
        'AWS::Bedrock::KnowledgeBase',
        'AWS::Bedrock::DataSource',
        'AWS::S3::Bucket',
        'AWS::OpenSearchServerless::Collection',
      ])
    );
    expect(createdTypes).not.toContain('Custom::CDKBucketDeployment');

    for (const type of [
      'AWS::Bedrock::KnowledgeBase',
      'AWS::OpenSearchServerless::Collection',
    ]) {
      expect(nameOf(created, type)).toBe('genucrew-team');
      expect(nameOf(created, type)).not.toBe(
        nameOf(withAdditional.primary, type)
      );
    }
  });

  test('adding, removing or reordering entries leaves the others be', () => {
    const before = synth({
      env: 'crew',
      ragKnowledgeBaseAdditional: [LAWS, HR, TEAM],
    });
    const reordered = synth({
      env: 'crew',
      ragKnowledgeBaseAdditional: [TEAM, HR, LAWS],
    });
    const middleRemoved = synth({
      env: 'crew',
      ragKnowledgeBaseAdditional: [LAWS, TEAM],
    });

    const teamStack = 'RagKnowledgeBaseStackAdditionalTeamcrew';
    for (const after of [reordered, middleRemoved]) {
      // The same stack, with the same resources
      expect(after.additional[teamStack]).toEqual(before.additional[teamStack]);
      // Each key still names the same knowledge base
      const ids = knowledgeBaseIdsByKey(after.main);
      const idsBefore = knowledgeBaseIdsByKey(before.main);
      expect(ids.laws).toEqual(idsBefore.laws);
      expect(ids.team).toEqual(idsBefore.team);
    }
    expect(knowledgeBaseIdsByKey(before.main).laws.id).toBe('KBEXIST01');
    expect(knowledgeBaseIdsByKey(before.main).team.id).toContain(teamStack);
    expect(knowledgeBaseIdsByKey(middleRemoved.main).hr).toBeUndefined();
  });

  test('the primary knowledge base stays the same', () => {
    expect(withAdditional.primary).toEqual(base.primary);
  });

  test('each entry may have its own storage type', () => {
    const { additional, main } = synth({
      env: 'crew',
      ragKnowledgeBaseStorageType: 'opensearch',
      ragKnowledgeBaseAdditional: [
        { ...LAWS, storageType: 'managed' },
        { ...TEAM, storageType: 's3vectors' },
        HR,
      ],
    });
    const team = types(additional['RagKnowledgeBaseStackAdditionalTeamcrew']);
    expect(team).toEqual(
      expect.arrayContaining([
        'AWS::Bedrock::KnowledgeBase',
        'AWS::S3Vectors::VectorBucket',
        'AWS::S3Vectors::Index',
      ])
    );
    expect(team).not.toContain('AWS::OpenSearchServerless::Collection');
    // Without its own, the storage type of the deployment
    expect(
      types(additional['RagKnowledgeBaseStackAdditionalHrcrew'])
    ).toContain('AWS::OpenSearchServerless::Collection');

    const ids = knowledgeBaseIdsByKey(main);
    expect(ids.laws.type).toBe('managed');
    expect(ids.team.type).toBe('s3vectors');
    expect(ids.hr.type).toBe('opensearch');
  });

  test('the RAG chat, the agent search and the downloads know all of them', () => {
    const fns = functionsWithEnv(
      withAdditional.main,
      'KNOWLEDGE_BASE_ADDITIONAL'
    );
    // The API, predictStream and AgentDocumentSearch
    expect(fns).toHaveLength(3);
    for (const fn of fns) {
      const entries = resolvedJson(rawEnv(fn, 'KNOWLEDGE_BASE_ADDITIONAL')) as {
        key: string;
      }[];
      expect(entries.map((kb) => kb.key)).toEqual(['laws', 'team']);
      expect(envValue(fn, 'KNOWLEDGE_BASE_STORAGE_TYPE')).toBe(
        JSON.stringify(stackInput.ragKnowledgeBaseStorageType ?? 'opensearch')
      );
    }
  });

  test('the agent search may retrieve from all of them', () => {
    const [fn] = functionsWithEnv(
      withAdditional.main,
      'KNOWLEDGE_BASE_HYBRID_SEARCH'
    ).filter((f) => rawEnv(f, 'TABLE_NAME') === undefined);
    const roleId = JSON.stringify(fn.Properties?.Role).match(
      /"Fn::GetAtt":\["([^"]+)"/
    )![1];
    const retrieve = resources(withAdditional.main)
      .filter(
        (r) =>
          r.Type === 'AWS::IAM::Policy' &&
          JSON.stringify(r.Properties?.Roles).includes(roleId)
      )
      .flatMap(
        (p) =>
          (
            p.Properties?.PolicyDocument as {
              Statement: { Action: unknown; Resource: unknown }[];
            }
          ).Statement
      )
      .find((s) => s.Action === 'bedrock:Retrieve')!;
    expect(retrieve.Resource).toHaveLength(3);
    expect(JSON.stringify(retrieve.Resource)).toContain(
      'knowledge-base/KBEXIST01'
    );
  });

  test('documents of the created knowledge base may be downloaded, checked with its filters', () => {
    const [api] = functionsWithEnv(withAdditional.main, 'DOCUMENT_SOURCES');
    const sources = resolvedJson(rawEnv(api, 'DOCUMENT_SOURCES')) as {
      kind: string;
      knowledgeBaseKey?: string;
    }[];
    expect(
      sources
        .filter((s) => s.kind === 'knowledgeBase')
        .map((s) => s.knowledgeBaseKey)
    ).toEqual([undefined, 'team']);
  });

  test('the browser and the agents get the keys, labels, descriptions and storage types, not the ids', () => {
    const text = JSON.stringify(withAdditional.main);
    const info = JSON.stringify([
      {
        key: 'laws',
        label: 'Laws',
        description: 'l',
        storageType: 'opensearch',
      },
      {
        key: 'team',
        label: 'Team',
        description: 't',
        storageType: 'opensearch',
      },
    ]);
    expect(text).toContain(
      JSON.stringify({ VITE_APP_RAG_KNOWLEDGE_BASE_ADDITIONAL: info }).slice(
        1,
        -1
      )
    );
    expect(withAdditional.main.Outputs.RagKnowledgeBaseAdditional.Value).toBe(
      Buffer.from(info).toString('base64')
    );

    const config = resources(withAdditional.main).find(
      (r) =>
        r.Type === 'AWS::SSM::Parameter' &&
        JSON.stringify(r.Properties).includes('userPoolClientId')
    );
    const configText = JSON.stringify(config?.Properties);
    expect(configText).toContain('documentSearchKnowledgeBases');
    expect(configText).not.toContain('KBEXIST01');
  });
});

describe('validation of ragKnowledgeBaseAdditional', () => {
  const valid = (input: Partial<typeof stackInput>) =>
    stackInputSchema.safeParse({ ...stackInput, ...input }).success;

  test('needs the knowledge base RAG', () => {
    expect(
      valid({
        ragKnowledgeBaseEnabled: false,
        ragKnowledgeBaseAdditional: ADDITIONAL,
      })
    ).toBe(false);
    expect(valid({ ragKnowledgeBaseAdditional: ADDITIONAL })).toBe(true);
  });

  test('keys are short lowercase names, unique and not default', () => {
    for (const key of ['Laws', 'la-ws', 'la_ws', '1laws', '', 'a'.repeat(21)]) {
      expect(valid({ ragKnowledgeBaseAdditional: [{ ...TEAM, key }] })).toBe(
        false
      );
    }
    expect(
      valid({ ragKnowledgeBaseAdditional: [{ ...TEAM, key: 'a'.repeat(20) }] })
    ).toBe(true);
    expect(
      valid({ ragKnowledgeBaseAdditional: [{ ...TEAM, key: 'default' }] })
    ).toBe(false);
    expect(
      valid({
        ragKnowledgeBaseAdditional: [TEAM, { ...HR, key: TEAM.key }],
      })
    ).toBe(false);
  });

  test('labels are unique', () => {
    expect(
      valid({
        ragKnowledgeBaseAdditional: [TEAM, { ...HR, label: TEAM.label }],
      })
    ).toBe(false);
  });

  test('a created one takes the options of the primary one only where its storage type has them', () => {
    const managedTeam = [{ ...TEAM, storageType: 'managed' as const }];
    expect(
      valid({
        ragKnowledgeBaseAdvancedParsing: true,
        ragKnowledgeBaseAdditional: managedTeam,
      })
    ).toBe(false);
    expect(
      valid({
        ragKnowledgeBaseStandbyReplicas: true,
        ragKnowledgeBaseAdditional: managedTeam,
      })
    ).toBe(false);
    expect(
      valid({
        ragKnowledgeBaseBinaryVector: true,
        ragKnowledgeBaseAdditional: [{ ...TEAM, storageType: 's3vectors' }],
      })
    ).toBe(false);
    // One given by id is not created, so the options do not apply to it
    expect(
      valid({
        ragKnowledgeBaseAdvancedParsing: true,
        ragKnowledgeBaseAdditional: [{ ...LAWS, storageType: 'managed' }],
      })
    ).toBe(true);
  });
});
