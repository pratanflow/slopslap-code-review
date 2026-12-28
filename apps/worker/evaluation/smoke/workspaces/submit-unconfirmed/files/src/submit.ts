import { mustConfirmAddress } from './rules.js';

export function isSubmitDisabled(edited: boolean, addressConfirmed: boolean) {
  return edited && mustConfirmAddress && !addressConfirmed;
}
