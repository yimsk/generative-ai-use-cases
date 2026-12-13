import type { TestFixtures } from 'e2e';

/**
 * Send a message on a chat screen and check that the assistant replied.
 * The tests do not check what the model answered.
 */
export async function sendAndExpectReply(
  { agent }: Pick<TestFixtures, 'agent'>,
  question: string
) {
  // The send button has no accessible name, and a step that taps such a
  // control is not recorded for replay. Enter sends the message too.
  await agent.act(
    'Type the chat message {question} into the message box and press Enter to send it.',
    { params: { question } }
  );

  await agent.waitFor(
    'The message {question} is shown in the conversation, the assistant has finished its reply below it, and nothing is still being generated.',
    { params: { question }, timeout: 90_000 }
  );
  // The chat history in the sidebar lists the titles of earlier chats, which
  // are not part of this conversation.
  await agent.assert(
    'The conversation shows no error message. Ignore the chat history in the sidebar.'
  );
}
