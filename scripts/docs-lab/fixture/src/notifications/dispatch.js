import { TEMPLATES } from './templates.js';

export function dispatch(event, order, recipient, senders) {
  const render = TEMPLATES[event];
  if (!render) throw new Error(`unknown_event:${event}`);
  const channel = recipient.prefersSms && recipient.phone ? 'sms' : 'email';
  return senders[channel](recipient, render(order));
}
