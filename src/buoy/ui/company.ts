import firstRun from '../../first-run.json'
import { escape, section } from './html'

interface CompanyContent {
 about?: string
 offers?: { name: string }[]
}

export function companySection() {
 const { content } = firstRun as { content?: CompanyContent }
 if (!content) return ''
 const about = content.about?.trim()
 const offers = content.offers?.map(offer => offer.name.trim()).filter(Boolean) ?? []
 if (!about && !offers.length) return ''
 const description = about ? `<p>${escape(about)}</p>` : ''
 const products = offers.length
  ? `<h3>Products and services</h3><ul>${offers.map(name => `<li>${escape(name)}</li>`).join('')}</ul>`
  : ''
 return section('Company overview', description + products, 'company-overview')
}
