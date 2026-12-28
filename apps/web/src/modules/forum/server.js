import { cache } from 'react';
import { fetchData } from '@/lib/server/api';

/**
 * 论坛模块服务端数据获取。
 *
 * 从 lib/server/topics.js 拆出（话题/分类/帖子/标签/统计 + 分类树组装）。
 * 复用底座的 fetchData（lib/server/api.js）：成功取数、失败兜底，限速 429 自动上抛。
 * 注：打赏相关（getRewardStats / getRewardEnabledStatus）属 rewards 扩展，已移至
 * '@/extensions/rewards/server'。
 */

/**
 * 服务端获取话题列表数据
 * @param {Object} params - 查询参数
 * @param {number} params.page - 页码
 * @param {number} params.limit - 每页数量
 * @param {string} params.sort - 排序方式
 * @param {string} params.categoryId - 分类ID
 * @param {string} params.tag - 标签
 * @param {string} params.status - 状态
 * @returns {Promise<Object>} 话题列表数据
 */
export async function getTopicsData(params = {}) {
  const {
    page = 1,
    limit = 20,
    sort = 'latest',
    categoryId,
    tag,
    status,
  } = params;

  const queryParams = new URLSearchParams({
    page: page.toString(),
    limit: limit.toString(),
    sort,
  });

  if (categoryId) {
    queryParams.set('categoryId', categoryId);
  }

  if (tag) {
    queryParams.set('tag', tag);
  }

  if (status) {
    queryParams.set('status', status);
  }

  return fetchData(`/topics?${queryParams}`, {
    fallback: { items: [], total: 0, limit: 20 },
  });
}

/**
 * 服务端获取所有分类
 * @param {Object} params - 查询参数
 * @param {boolean} params.isFeatured - 是否只获取精选分类
 * @param {string} params.search - 搜索关键词
 * @returns {Promise<Array>} 分类列表
 */
export async function getCategoriesData(params = {}) {
  const { isFeatured, search } = params;
  const queryParams = new URLSearchParams();

  if (isFeatured !== undefined) {
    queryParams.set('isFeatured', isFeatured.toString());
  }

  if (search) {
    queryParams.set('search', search);
  }

  const queryString = queryParams.toString();
  const url = queryString ? `/categories?${queryString}` : '/categories';

  return fetchData(url, { fallback: [] });
}

/**
 * 服务端获取精选分类（使用 React cache 在同一渲染周期内跨 PageLayout / HomePage 自动去重）
 */
export const getFeaturedCategoriesData = cache(async () => {
  return getCategoriesData({ isFeatured: true });
});

/**
 * 服务端根据slug获取分类
 * @param {string} slug - 分类slug
 * @returns {Promise<Object|null>} 分类数据
 */
export const getCategoryBySlug = cache(async (slug) => {
  return fetchData(`/categories/${slug}`, { fallback: null });
});

/**
 * 服务端获取统计数据
 * @returns {Promise<Object>} 统计数据
 */
export const getStatsData = cache(async () => {
  // 成功但无数据时返回 null（沿用原行为）；失败兜底为零值统计对象
  return fetchData('/stats', {
    fallback: { totalTopics: 0, totalPosts: 0, totalUsers: 0, online: { members: 0, guests: 0, total: 0 } },
    select: (data) => data || null,
  });
});

/**
 * 服务端获取热门标签
 * @param {Object} params - 查询参数
 * @param {number} params.limit - 数量
 * @returns {Promise<Array>} 标签列表
 */
export async function getTagsData(params = {}) {
  const { limit = 20 } = params;
  return fetchData(`/tags?limit=${limit}`, {
    fallback: [],
    select: (data) => data?.items || [],
  });
}

/**
 * 服务端获取单个话题数据
 * 使用 React cache 确保同一渲染周期内的重复请求被去重
 * @param {number|string} id - 话题ID
 * @returns {Promise<Object|null>} 话题数据
 */
export const getTopicData = cache(async (id) => {
  return fetchData(`/topics/${id}`, { fallback: null });
});

/**
 * 服务端获取话题回复数据
 * @param {number|string} topicId - 话题ID
 * @param {number} page - 页码
 * @param {number} limit - 每页数量
 * @returns {Promise<Object>} 回复列表数据
 */
export async function getPostsData(topicId, page = 1, limit = 20) {
  const params = new URLSearchParams({
    topicId: topicId.toString(),
    page: page.toString(),
    limit: limit.toString(),
  });

  return fetchData(`/posts?${params}`, { fallback: { items: [], total: 0 } });
}

/**
 * 服务端根据话题 ID 和楼层号获取所在页码（用于 /topic/:id/:postNumber 直达）
 * @param {number|string} topicId - 话题ID
 * @param {number|string} postNumber - 楼层号
 * @param {number} limit - 每页数量
 * @returns {Promise<Object|null>} 位置信息 { postId, postNumber, position, page, limit } 或 null
 */
export async function getPostPositionData(topicId, postNumber, limit = 20) {
  const params = new URLSearchParams({
    topicId: topicId.toString(),
    postNumber: postNumber.toString(),
    limit: limit.toString(),
  });

  return fetchData(`/posts/position?${params}`, { fallback: null });
}

/**
 * 服务端获取单个标签数据
 * @param {string} slug - 标签slug
 * @returns {Promise<Object|null>} 标签数据
 */
export const getTagData = cache(async (slug) => {
  return fetchData(`/tags/${slug}`, { fallback: null });
});

/**
 * 将扁平分类列表组装为树形结构
 * @param {Array} data - 扁平分类列表
 * @returns {Array} 树形分类列表
 */
export function buildCategoryTree(data) {
  const categoryMap = new Map();
  const rootCategories = [];

  data.forEach(cat => {
    categoryMap.set(cat.id, { ...cat, subcategories: [] });
  });

  data.forEach(cat => {
    const category = categoryMap.get(cat.id);
    if (cat.parentId) {
      const parent = categoryMap.get(cat.parentId);
      if (parent) {
        parent.subcategories.push(category);
      } else {
        // 防御性兜底：若父分类不可见但子分类可见，提升为顶级避免静默丢失
        rootCategories.push(category);
      }
    } else {
      rootCategories.push(category);
    }
  });

  const sortCategoriesComparator = (a, b) => {
    const featuredDiff = (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
    if (featuredDiff !== 0) return featuredDiff;
    const posDiff = (a.position ?? 0) - (b.position ?? 0);
    return posDiff !== 0 ? posDiff : a.name.localeCompare(b.name);
  };
  const sortCategories = (cats) => {
    cats.sort(sortCategoriesComparator);
    cats.forEach(cat => {
      if (cat.subcategories.length > 0) {
        sortCategories(cat.subcategories);
      }
    });
  };
  sortCategories(rootCategories);

  const calculateTotalStats = (category) => {
    let topics = category.topicCount || 0;
    let posts = category.postCount || 0;
    let views = category.viewCount || 0;
    if (category.subcategories.length > 0) {
      category.subcategories.forEach(sub => {
        const childStats = calculateTotalStats(sub);
        topics += childStats.topics;
        posts += childStats.posts;
        views += childStats.views;
      });
    }
    // 统一口径：totalTopics/totalPosts/totalViews 均为含子版块的递归聚合值
    category.totalTopics = topics;
    category.totalPosts = posts;
    category.totalViews = views;
    return { topics, posts, views };
  };
  rootCategories.forEach(calculateTotalStats);

  return rootCategories;
}

/**
 * 服务端获取分类树形数据（获取 + 组装）
 * @returns {Promise<Array>} 树形分类列表
 */
export async function getCategoriesTree() {
  const data = await getCategoriesData();
  return buildCategoryTree(data);
}
