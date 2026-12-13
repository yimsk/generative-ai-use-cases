import type { TestFixtures } from 'e2e';
import type { WebFixtures } from '@e2e-dev/web';

/**
 * Send a message on a chat screen and check that the assistant replied.
 * The tests do not check what GenU answered.
 */
export async function sendAndExpectReply(
  { agent, browser }: Pick<TestFixtures & WebFixtures, 'agent' | 'browser'>,
  question: string
) {
  // The recorded step ends with the message typed, before it is sent. A
  // recording keeps what appeared on the screen after the step as its
  // result, and the reply of GenU differs on every run: a step that also
  // sent the message would not replay.
  await agent.act(
    'Type the chat message {question} into the message box. Do not send it.',
    { params: { question } }
  );
  // Enter sends the message from the message box, which has the focus. The
  // send button has no accessible name, and a step that taps such a control
  // gets a recording that never replays.
  await browser.keyboard.press('Enter');

  await agent.waitFor(
    'The message {question} is shown in the conversation with a reply of the assistant below it, and the reply is complete: the button that starts the conversation over is enabled.',
    { params: { question }, timeout: 90_000 }
  );
  // The chat history in the sidebar lists the titles of earlier chats, which
  // are not part of this conversation. A reply that declines to answer is
  // still a reply: a Knowledge Base whose data source has not been synced
  // answers every question with "Sorry, I am unable to assist you with this
  // request.", and the tests do not check what GenU answered.
  await agent.assert(
    'The conversation shows no error message of the application. A reply in which the assistant says that it cannot answer or cannot help is a reply, not an error. Ignore the chat history in the sidebar.'
  );
}
