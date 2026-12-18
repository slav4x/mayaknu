import {defineConfig} from 'astro/config'
export default defineConfig({site:'https://mayaknu.ru',trailingSlash:'always',vite:{server:{proxy:{'/api':'http://localhost:8080'}}}})
