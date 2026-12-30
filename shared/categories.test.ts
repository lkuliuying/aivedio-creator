import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CATEGORY_ALL, CATEGORY_UNCATEGORIZED, MAX_CATEGORIES, MAX_CATEGORY_LENGTH, UNCATEGORIZED_LABEL,
  categoryKey, collectCategories, normalizeCategoryName, sanitizeCategoryList, validateCategoryName,
} from './categories.ts';

test('分类名称折叠空白、保留大小写，比较时去除首尾空格并忽略大小写', () => {
  assert.equal(normalizeCategoryName('  MV　  预告\u00a0 '), 'MV 预告');
  assert.equal(validateCategoryName('  MV　  预告\u00a0 '), 'MV 预告');
  assert.equal(categoryKey('  MV 预告  '), 'mv 预告');
  assert.equal(categoryKey('  A  B  '), 'a  b');
  for (const raw of [undefined, null, 1, {}, [], '', '  　']) {
    assert.equal(normalizeCategoryName(raw), undefined);
    assert.throws(() => validateCategoryName(raw), /分类名称/);
  }
});

test('分类不允许控制字符、换行或保留名称', () => {
  for (const char of ['\0', '\t', '\r', '\n', '\u001f', '\u007f']) {
    assert.equal(normalizeCategoryName('片段' + char), undefined);
    assert.throws(() => validateCategoryName('片段' + char), /控制字符/);
  }
  for (const char of ['\u0085', '\u2028', '\u2029']) {
    assert.throws(() => validateCategoryName('片段' + char), /换行/);
  }
  assert.equal(CATEGORY_ALL, 'all');
  assert.equal(CATEGORY_UNCATEGORIZED, '__uncategorized__');
  assert.equal(UNCATEGORIZED_LABEL, '未分类');
  for (const raw of ['全部', ' 未分类 ', 'all', ' All ', '__uncategorized__', '__UNCATEGORIZED__']) {
    assert.throws(() => validateCategoryName(raw), /保留/);
  }
});

test('分类长度按折叠空白后的名称计算，允许 32 个字符', () => {
  assert.equal(MAX_CATEGORY_LENGTH, 32);
  const full = '甲'.repeat(30) + '   乙';
  assert.equal(validateCategoryName(' ' + full), '甲'.repeat(30) + ' 乙');
  assert.throws(() => validateCategoryName(full + '丙'), /32/);
});

test('清洗分类清单跳过坏值，保留首次拼写和顺序，最多 50 项', () => {
  assert.equal(MAX_CATEGORIES, 50);
  for (const raw of [null, {}, '电影']) assert.deepEqual(sanitizeCategoryList(raw), []);
  const names = Array.from({ length: 51 }, (_, i) => '作品' + i);
  assert.deepEqual(sanitizeCategoryList([
    null, '全部', '', 'X\nY', '甲'.repeat(33), ' MV   预告 ', 'mv 预告', 1, ...names,
  ]), ['MV 预告', ...names.slice(0, 49)]);
});

test('分类清单优先使用配置顺序，再按作品出现顺序补充未登记分类', () => {
  const projects = [{}, { category: 'mv' }, { category: ' 作品　 甲 ' }, { category: '作品 甲' },
    { category: 'ALL' }, { category: '短片' }, { category: '未分类' }];
  assert.deepEqual(collectCategories([' MV ', '剧情', 'mv', ''], projects), ['MV', '剧情', '作品 甲', '短片']);
  const full = Array.from({ length: MAX_CATEGORIES }, (_, i) => '分类' + i);
  assert.deepEqual(collectCategories(full, [{ category: '外部作品' }]), [...full, '外部作品']);
});
