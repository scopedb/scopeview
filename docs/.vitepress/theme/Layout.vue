<script setup lang="ts">
import { useData } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { computed } from 'vue';
import { sidebar } from '../navigation.js';
import NotFoundPage from './NotFoundPage.vue';

const { Layout } = DefaultTheme;
const { page, frontmatter } = useData();

const docBreadcrumb = computed<{ section: string; label: string } | null>(() => {
  if (
    page.value.isNotFound ||
    frontmatter.value.layout === 'page' ||
    frontmatter.value.layout === 'home'
  ) {
    return null;
  }
  const cleanPath = `/${page.value.relativePath.replace(/(?:^|\/)index\.md$/, '').replace(/\.md$/, '')}`;
  for (const group of sidebar) {
    for (const item of group.items) {
      if (item.link === cleanPath) {
        return {
          section: group.text,
          label: item.text
        };
      }
    }
  }
  if (page.value.title) {
    return {
      section: 'Docs',
      label: page.value.title
    };
  }
  return null;
});
</script>

<template>
  <Layout>
    <template #doc-before>
      <div v-if="docBreadcrumb" class="sv-doc-breadcrumb" aria-label="Section breadcrumb">
        <span class="sv-doc-eyebrow">
          <span>{{ docBreadcrumb.section }}</span>
          <span class="sv-doc-eyebrow__sep" aria-hidden="true">/</span>
          <span class="sv-doc-eyebrow__leaf">{{ docBreadcrumb.label }}</span>
        </span>
      </div>
    </template>

    <template #not-found>
      <NotFoundPage />
    </template>
  </Layout>
</template>
