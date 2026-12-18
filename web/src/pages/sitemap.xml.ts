import {pages} from '../content'
export const GET=()=>new Response('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+Object.keys(pages).map(url=>'<url><loc>https://mayaknu.ru'+url+'</loc></url>').join('')+'</urlset>')
