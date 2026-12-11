import { CheerioAPI, load as loadCheerio } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
// const novelStatus = require('@/types/constants');
// const isUrlAbsolute = require('@/lib/utils');
// const parseDate = require('@libs/parseDate');

class SyosetuNoc implements Plugin.PluginBase {
  id = 'noc.syosetu';
  name = 'Syosetu R18 (Nocturne)';
  icon = 'src/jp/syosetu/icon.png';
  site = 'https://noc.syosetu.com/';
  novelPrefix = 'https://novel18.syosetu.com';
  version = '1.0.0';
  headers = {
    Cookie: 'over18=yes',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  };
  searchUrl = (pagenum?: number, order?: string) => {
    return `${this.site}search/search/search.php?order=${order || 'hyoka'}${
      pagenum !== undefined
        ? `&p=${pagenum <= 1 || pagenum > 100 ? '1' : pagenum}` // check if pagenum is between 1 and 100
        : '' // if isn't don't set ?p
    }`;
  };
  private async fetchList(url: string): Promise<Plugin.NovelItem[]> {
    const body = await (await fetchApi(url, { headers: this.headers })).text();
    const $ = loadCheerio(body);
    const novels: Plugin.NovelItem[] = [];
    $('.searchkekka_box .novel_h a').each((_, e) => {
      const href = $(e).attr('href');
      if (!href) return;
      novels.push({
        name: $(e).text().trim(),
        path: href.replace(this.novelPrefix, ''),
      });
    });
    return novels;
  }
  async popularNovels(
    pageNo: number,
    { filters }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    return this.fetchList(this.searchUrl(pageNo, filters.order.value));
  }
  private async parseChaptersFromPage(
    loadedCheerio: CheerioAPI,
  ): Promise<Plugin.ChapterItem[]> {
    const chapters: Plugin.ChapterItem[] = [];

    loadedCheerio('.p-eplist__sublist').each((_, element) => {
      const chapterLink = loadedCheerio(element).find('a');
      const chapterUrl = chapterLink.attr('href');
      const chapterName = chapterLink.text().trim();
      const releaseDate = loadedCheerio(element)
        .find('.p-eplist__update')
        .text()
        .trim()
        .split(' ')[0]
        .replace(/\//g, '-');

      if (chapterUrl) {
        chapters.push({
          name: chapterName,
          releaseTime: releaseDate,
          path: chapterUrl.replace(this.novelPrefix, ''),
        });
      }
    });

    return chapters;
  }
  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    // First fetch main page
    const result = await fetchApi(this.novelPrefix + novelPath, {
      headers: this.headers,
    });
    const body = await result.text();
    const loadedCheerio = loadCheerio(body);

    // Parse status
    let status = 'Unknown';
    if (
      loadedCheerio('.c-announce').text().includes('連載中') ||
      loadedCheerio('.c-announce').text().includes('未完結')
    ) {
      status = NovelStatus.Ongoing;
    } else if (
      loadedCheerio('.c-announce').text().includes('更新されていません')
    ) {
      status = NovelStatus.OnHiatus;
    } else if (loadedCheerio('.c-announce').text().includes('完結')) {
      status = NovelStatus.Completed;
    }

    // Create novel object with metadata
    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: loadedCheerio('.p-novel__title').text(),
      author: loadedCheerio('.p-novel__author')
        .text()
        .replace('作者：', '')
        .trim(),
      status: status,
      artist: '',
      chapters: [],
      genres: loadedCheerio('meta[property="og:description"]')
        .attr('content')
        ?.split(' ')
        .join(','), // Get genres from meta tag
    };

    // Get summary if available
    novel.summary = loadedCheerio('#novel_ex').html() || '';

    const chapters: Plugin.ChapterItem[] = [];

    // Get last page URL first
    const lastPageLink = loadedCheerio('.c-pager__item--last').attr('href');

    if (!lastPageLink) {
      // If no pagination, just parse chapters from the current page
      loadedCheerio('.p-eplist__sublist').each((_, element) => {
        const chapterLink = loadedCheerio(element).find('a');
        const chapterUrl = chapterLink.attr('href');
        const chapterName = chapterLink.text().trim();
        const releaseDate = loadedCheerio(element)
          .find('.p-eplist__update')
          .text()
          .trim()
          .split(' ')[0]
          .replace(/\//g, '-');

        if (chapterUrl) {
          chapters.push({
            name: chapterName,
            releaseTime: releaseDate,
            path: chapterUrl.replace(this.novelPrefix, ''),
          });
        }
      });
    } else {
      const lastPageMatch = lastPageLink.match(/\?p=(\d+)/);
      const totalPages = lastPageMatch ? parseInt(lastPageMatch[1]) : 1;

      // Fetch all pages in parallel for better performance
      const pagePromises = Array.from({ length: totalPages }, (_, i) =>
        fetchApi(`${this.novelPrefix}${novelPath}?p=${i + 1}`, {
          headers: this.headers,
        }).then(r => r.text()),
      );

      const pageResults = await Promise.all(pagePromises);

      // Process each page's chapters
      pageResults.forEach(pageBody => {
        const pageCheerio = loadCheerio(pageBody);
        pageCheerio('.p-eplist__sublist').each((_, element) => {
          const chapterLink = pageCheerio(element).find('a');
          const chapterUrl = chapterLink.attr('href');
          const chapterName = chapterLink.text().trim();
          const releaseDate = pageCheerio(element)
            .find('.p-eplist__update')
            .text()
            .trim()
            .split(' ')[0]
            .replace(/\//g, '-');

          if (chapterUrl) {
            chapters.push({
              name: chapterName,
              releaseTime: releaseDate,
              path: chapterUrl.replace(this.novelPrefix, ''),
            });
          }
        });
      });
    }

    novel.chapters = chapters;
    return novel;
  }
  async parseChapter(chapterPath: string): Promise<string> {
    const result = await fetchApi(this.novelPrefix + chapterPath, {
      headers: this.headers,
    });
    const body = await result.text();

    const cheerioQuery = loadCheerio(body);

    // Get the chapter title
    const chapterTitle = cheerioQuery('.p-novel__title').html() || '';

    // Get the chapter content
    const chapterContent =
      cheerioQuery(
        '.p-novel__body .p-novel__text:not([class*="p-novel__text--"])',
      ).html() || '';

    // Combine title and content with proper HTML structure
    return `<h1>${chapterTitle}</h1>${chapterContent}`;
  }
  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.fetchList(
      this.searchUrl(pageNo) + '&word=' + encodeURIComponent(searchTerm),
    );
  }

  resolveUrl(path: string): string {
    return this.novelPrefix + path;
  }
  filters = {
    order: {
      type: FilterTypes.Picker,
      label: 'Order',
      options: [
        { label: 'Rating', value: 'hyoka' },
        { label: 'Newest', value: 'new' },
        { label: 'Weekly points', value: 'weeklypoint' },
        { label: 'Daily points', value: 'dailypoint' },
        { label: 'Favorites', value: 'favnovelcnt' },
      ],
      value: 'hyoka',
    },
  } satisfies Filters;
}

export default new SyosetuNoc();
