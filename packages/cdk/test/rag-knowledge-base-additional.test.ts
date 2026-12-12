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

const ADDITIONAL = [
  { label: 'A', description: 'a', id: 'KBEXIST01' },
  { label: 'B', description: 'b' },
];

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
  return {
    stacks,
    names: app.node.children
      .filter((c): c is cdk.Stack => c instanceof cdk.Stack)
      .map((s) => s.stackName),
    main: Template.fromStack(stacks.generativeAiUseCasesStack).toJSON(),
    primary: Template.fromStack(stacks.ragKnowledgeBaseStack!).toJSON(),
    additional: stacks.additionalRagKnowledgeBaseStacks.map((s) =>
      Template.fromStack(s).toJSON()
    ),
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

const envValue = (fn: Resource, name: string) =>
  JSON.stringify(
    (fn.Properties?.Environment as { Variables: Record<string, unknown> })
      .Variables[name]
  );

describe('additional knowledge bases (ragKnowledgeBaseAdditional)', () => {
  const base = synth({});
  const withAdditional = synth({ ragKnowledgeBaseAdditional: ADDITIONAL });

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

  test('an entry without an id creates a knowledge base, without the sample documents', () => {
    expect(withAdditional.names).toContain('RagKnowledgeBaseStackAdditional2');
    expect(withAdditional.names).not.toContain(
      'RagKnowledgeBaseStackAdditional1'
    );
    expect(withAdditional.additional).toHaveLength(1);
    const [created] = withAdditional.additional;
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

    const nameOf = (template: Record<string, unknown>, type: string) =>
      resources(template).find((r) => r.Type === type)?.Properties?.Name;
    for (const type of [
      'AWS::Bedrock::KnowledgeBase',
      'AWS::OpenSearchServerless::Collection',
    ]) {
      expect(nameOf(created, type)).toBe('genu-kb2');
      expect(nameOf(created, type)).not.toBe(
        nameOf(withAdditional.primary, type)
      );
    }
  });

  test('the primary knowledge base stays the same', () => {
    expect(withAdditional.primary).toEqual(base.primary);
  });

  test('the RAG chat and the agent search get both, keyed kb1 and kb2', () => {
    const fns = functionsWithEnv(
      withAdditional.main,
      'KNOWLEDGE_BASE_ADDITIONAL'
    );
    // predictStream and AgentDocumentSearch
    expect(fns).toHaveLength(2);
    for (const fn of fns) {
      const value = envValue(fn, 'KNOWLEDGE_BASE_ADDITIONAL');
      expect(value).toContain('KBEXIST01');
      expect(value).toContain('\\"key\\":\\"kb1\\"');
      expect(value).toContain('\\"key\\":\\"kb2\\"');
      // The created knowledge base's id comes from its stack
      expect(value).toContain('Fn::ImportValue');
    }
  });

  test('the agent search may retrieve from all of them', () => {
    const [fn] = functionsWithEnv(
      withAdditional.main,
      'KNOWLEDGE_BASE_HYBRID_SEARCH'
    ).filter((f) => envValue(f, 'TABLE_NAME') === undefined);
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

  test('documents of the created knowledge base may be downloaded', () => {
    const [api] = functionsWithEnv(withAdditional.main, 'DOCUMENT_SOURCES');
    const sources = envValue(api, 'DOCUMENT_SOURCES');
    // The primary bucket and the created one
    expect(sources.match(/knowledgeBase/g)).toHaveLength(2);
    expect(sources).toContain('Fn::ImportValue');
  });

  test('the browser and the agents get the keys, labels and descriptions, not the ids', () => {
    const text = JSON.stringify(withAdditional.main);
    const info = JSON.stringify([
      { key: 'kb1', label: 'A', description: 'a' },
      { key: 'kb2', label: 'B', description: 'b' },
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

  test('a created one with S3 Vectors has its own vector store', () => {
    const { additional } = synth({
      ragKnowledgeBaseStorageType: 's3vectors',
      ragKnowledgeBaseAdditional: ADDITIONAL,
    });
    const createdTypes = types(additional[0]);
    expect(createdTypes).toEqual(
      expect.arrayContaining([
        'AWS::Bedrock::KnowledgeBase',
        'AWS::S3Vectors::VectorBucket',
        'AWS::S3Vectors::Index',
      ])
    );
    expect(createdTypes).not.toContain('AWS::OpenSearchServerless::Collection');
    expect(createdTypes).not.toContain('Custom::CDKBucketDeployment');
  });

  test('needs the knowledge base RAG and unique labels', () => {
    expect(
      stackInputSchema.safeParse({
        ...stackInput,
        ragKnowledgeBaseEnabled: false,
        ragKnowledgeBaseAdditional: ADDITIONAL,
      }).success
    ).toBe(false);
    expect(
      stackInputSchema.safeParse({
        ...stackInput,
        ragKnowledgeBaseAdditional: [ADDITIONAL[0], { ...ADDITIONAL[1] }].map(
          (kb) => ({ ...kb, label: 'same' })
        ),
      }).success
    ).toBe(false);
    expect(
      stackInputSchema.safeParse({
        ...stackInput,
        ragKnowledgeBaseAdditional: ADDITIONAL,
      }).success
    ).toBe(true);
  });
});
