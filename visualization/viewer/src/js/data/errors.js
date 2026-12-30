// Error whose message is safe and useful to show to the user as is.
// `file` says which input is at fault ('tiff', 'xml' or 'both').
export class InputError extends Error {
  constructor(message, hint = '', file = 'both') {
    super(message);
    this.name = 'InputError';
    this.hint = hint;
    this.file = file;
  }
}
