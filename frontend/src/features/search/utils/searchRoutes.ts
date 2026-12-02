import type { SearchResult } from '../services/searchService';

function getMetadataId(result: SearchResult, key: string): string | undefined {
  const value = result.metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function getSearchResultHref(result: SearchResult): string | undefined {
  switch (result.type) {
    case 'course':
      return `/courses/${encodeURIComponent(result.id)}`;
    case 'material':
      return `/knowledge-vault/${encodeURIComponent(result.id)}`;
    case 'unit': {
      const courseId = getMetadataId(result, 'courseId');
      return courseId
        ? `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(result.id)}`
        : undefined;
    }
    case 'topic': {
      const courseId = getMetadataId(result, 'courseId');
      const unitId = getMetadataId(result, 'unitId');
      return courseId && unitId
        ? `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(unitId)}/topics/${encodeURIComponent(result.id)}`
        : undefined;
    }
    case 'quiz': {
      const topicId = getMetadataId(result, 'topicId');
      const courseId = getMetadataId(result, 'courseId');
      const unitId = getMetadataId(result, 'unitId');
      if (topicId && courseId && unitId) {
        const returnTo = `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(unitId)}/topics/${encodeURIComponent(topicId)}`;
        return `/assessment/${encodeURIComponent(result.id)}?returnTo=${encodeURIComponent(returnTo)}`;
      }
      return `/assessment/${encodeURIComponent(result.id)}`;
    }
    default:
      return undefined;
  }
}
