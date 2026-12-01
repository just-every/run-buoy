// This edition's identity: what its installed Lobby and its run site say.
// Setup writes the name and colour to branding.json. Buoy's wording is in
// customization.json and can be edited independently of setup.
import type { EditionIdentity } from './base/identity'
import branding from './branding.json'
import customization from './buoy/customization.json'
import site from '../deploy-site.json'

export const identity: EditionIdentity = {
  product: branding.name,
  deployment: branding.name,
  purpose: customization.purpose,
  tagline: customization.tagline,
  signInPath: '/signin',
  // The run site `rer deploy --site` publishes (deploy-site.json).
  runSite: `https://${site.domain}`,
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: '/rer-theme.css',
  mark: '/brand/mark.svg',
  fonts: '/fonts/fonts.css',
  accentColor: branding.primaryColor,
}
