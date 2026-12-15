import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import tseslint from '@electron-toolkit/eslint-config-ts'
import boundaries from 'eslint-plugin-boundaries'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig } from 'eslint/config'

import { backendLineBudget } from './eslint.backend-line-budget.mjs'

export default defineConfig(
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/out',
      '**/output/**',
      '**/coverage',
      'artifacts/**',
      'scripts/**/*.cjs',
      'tests/electron/**/*.cjs',
      'tests/e2e/**/*.cjs',
      'playwright*.cjs'
    ]
  },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      'no-duplicate-imports': 'error',
      'no-empty': ['error', { allowEmptyCatch: true }],
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?:\\.\\./){3,}',
              message: '跨层导入请使用对应的 @别名。'
            }
          ]
        }
      ]
    }
  },
  {
    files: [
      'src/presentation/components/ui/**/*.{ts,tsx}',
      'src/presentation/components/ai-elements/**/*.{ts,tsx}'
    ],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      'react-refresh/only-export-components': [
        'error',
        {
          allowExportNames: ['buttonVariants', 'buttonGroupVariants']
        }
      ]
    }
  },
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?:\\.\\./)+src/',
              message: '测试引用 src/ 请使用对应的 @别名。'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      boundaries
    },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: ['./tsconfig.node.json', './tsconfig.web.json']
        }
      },
      'boundaries/include': ['src/**/*.{ts,tsx}'],
      'boundaries/dependency-nodes': ['require', 'import', 'dynamic-import', 'export'],
      'boundaries/elements': [
        { type: 'main-entry', pattern: 'src/main/index.ts', mode: 'full' },
        { type: 'main-assembly', pattern: 'src/main/createHomeBackend.ts', mode: 'full' },
        { type: 'main-assembly', pattern: 'src/main/projects/create.ts', mode: 'full' },
        {
          type: 'main-assembly',
          pattern: 'src/main/scenes/generation/create.ts',
          mode: 'full'
        },
        { type: 'main-assembly', pattern: 'src/main/scenes/preview/create.ts', mode: 'full' },
        { type: 'main-assembly', pattern: 'src/main/scenes/export/create.ts', mode: 'full' },
        { type: 'bootstrap-renderer', pattern: 'src/bootstrap/renderer.tsx', mode: 'full' },
        { type: 'dev-server', pattern: 'src/dev/server', mode: 'folder' },
        { type: 'dev-browser', pattern: 'src/dev/browser', mode: 'folder' },
        { type: 'dev-fixtures', pattern: 'src/dev/fixtures', mode: 'folder' },
        { type: 'main-appearance-private', pattern: 'src/main/appearance/file.ts', mode: 'full' },
        { type: 'main-appearance-private', pattern: 'src/main/appearance/fonts.ts', mode: 'full' },
        { type: 'main-appearance', pattern: 'src/main/appearance', mode: 'folder' },
        { type: 'main-system-path', pattern: 'src/main/system-path', mode: 'folder' },
        { type: 'main-app-update', pattern: 'src/main/app-update', mode: 'folder' },
        { type: 'main-connections', pattern: 'src/main/connections', mode: 'folder' },
        { type: 'main-projects-contracts', pattern: 'src/main/projects/Project.ts', mode: 'full' },
        {
          type: 'main-projects-contracts',
          pattern: 'src/main/projects/ProjectDomain.ts',
          mode: 'full'
        },
        {
          type: 'main-projects-contracts',
          pattern: 'src/main/projects/ProjectWorkspace.ts',
          mode: 'full'
        },
        {
          type: 'main-projects-contracts',
          pattern: 'src/main/projects/ProjectIdentityRepository.ts',
          mode: 'full'
        },
        {
          type: 'main-projects-contracts',
          pattern: 'src/main/projects/ProjectRegistrationResult.ts',
          mode: 'full'
        },
        { type: 'main-projects-contracts', pattern: 'src/main/projects/ports', mode: 'folder' },
        { type: 'main-projects-contracts', pattern: 'src/main/projects/models', mode: 'folder' },
        { type: 'main-projects-contracts', pattern: 'src/main/projects/events', mode: 'folder' },
        {
          type: 'main-projects-workspace-files',
          pattern: 'src/main/projects/projectWorkspaceFiles.ts',
          mode: 'full'
        },
        { type: 'main-projects', pattern: 'src/main/projects', mode: 'folder' },
        {
          type: 'main-project-files-storage',
          pattern: 'src/main/project-files/reading/ProjectFileReadWindow.ts',
          mode: 'full'
        },
        {
          type: 'main-project-files-storage',
          pattern: 'src/main/project-files/reading/projectFileReadErrors.ts',
          mode: 'full'
        },
        {
          type: 'main-project-files-storage',
          pattern: 'src/main/project-files/ProjectInputSourceDocument.ts',
          mode: 'full'
        },
        {
          type: 'main-project-files-contracts',
          pattern: 'src/main/project-files/models',
          mode: 'folder'
        },
        {
          type: 'main-project-files-contracts',
          pattern: 'src/main/project-files/ports',
          mode: 'folder'
        },
        { type: 'main-project-files', pattern: 'src/main/project-files', mode: 'folder' },
        {
          type: 'main-scene-canvas-contracts',
          pattern: 'src/main/scenes/canvas/services/validateSceneCanvasArrangement.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-canvas-contracts',
          pattern: 'src/main/scenes/canvas/models',
          mode: 'folder'
        },
        {
          type: 'main-scene-canvas-contracts',
          pattern: 'src/main/scenes/canvas/ports',
          mode: 'folder'
        },
        { type: 'main-scene-canvas', pattern: 'src/main/scenes/canvas', mode: 'folder' },
        {
          type: 'main-webgal-contracts',
          pattern: 'src/main/webgal/WebgalInfrastructureError.ts',
          mode: 'full'
        },
        { type: 'main-webgal-contracts', pattern: 'src/main/webgal/assetPath.ts', mode: 'full' },
        { type: 'main-webgal-contracts', pattern: 'src/main/webgal/compatibility', mode: 'folder' },
        { type: 'main-webgal-contracts', pattern: 'src/main/webgal/parser', mode: 'folder' },
        { type: 'main-webgal-contracts', pattern: 'src/main/webgal/WebgalSceneLocator.ts', mode: 'full' },
        { type: 'main-webgal-runtime', pattern: 'src/main/webgal/runtime', mode: 'folder' },
        { type: 'main-webgal-preview', pattern: 'src/main/webgal/preview', mode: 'folder' },
        { type: 'main-webgal', pattern: 'src/main/webgal', mode: 'folder' },
        {
          type: 'main-scene-preview-contracts',
          pattern: 'src/main/scenes/preview/source.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-preview-facts',
          pattern: 'src/main/scenes/preview/saveAuthority.ts',
          mode: 'full'
        },
        { type: 'main-scene-preview', pattern: 'src/main/scenes/preview', mode: 'folder' },
        { type: 'main-scene-export', pattern: 'src/main/scenes/export', mode: 'folder' },
        { type: 'main-git', pattern: 'src/main/git', mode: 'folder' },
        {
          type: 'main-project-versioning-contracts',
          pattern: 'src/main/project-versioning/types.ts',
          mode: 'full'
        },
        {
          type: 'main-project-versioning-contracts',
          pattern: 'src/main/project-versioning/contracts.ts',
          mode: 'full'
        },
        {
          type: 'main-project-versioning',
          pattern: 'src/main/project-versioning',
          mode: 'folder'
        },
        {
          type: 'project-versioning-entry',
          pattern: 'src/modules/project-versioning/services/ManageProjectVersioning.ts',
          mode: 'full'
        },
        { type: 'main-ai', pattern: 'src/main/ai', mode: 'folder' },
        {
          type: 'main-scene-generation-contracts',
          pattern: 'src/main/scenes/generation/state.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-generation-contracts',
          pattern: 'src/main/scenes/generation/request.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-generation-contracts',
          pattern: 'src/main/scenes/generation/failure.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-generation-contracts',
          pattern: 'src/main/scenes/generation/contracts.ts',
          mode: 'full'
        },
        {
          type: 'main-scene-generation-contracts',
          pattern: 'src/main/scenes/generation/errors.ts',
          mode: 'full'
        },
        { type: 'main-scene-generation', pattern: 'src/main/scenes/generation', mode: 'folder' },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/CandidatePreviewSession.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/CandidatePreviewSessionGateway.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/CandidatePreviewSessionLookup.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/CandidatePreviewSessionRecord.ts',
          mode: 'full'
        },
        { type: 'main-scenes-contracts', pattern: 'src/main/scenes/ParsedScene.ts', mode: 'full' },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneAssetReference.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneAssetReferenceGateway.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneIdentity.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneLocationResolver.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneLockState.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneReferenceFact.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneScriptParserGateway.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneSentenceLocation.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneSourceLocation.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneSourceReaderGateway.ts',
          mode: 'full'
        },
        {
          type: 'main-scenes-contracts',
          pattern: 'src/main/scenes/SceneSourceSnapshot.ts',
          mode: 'full'
        },
        { type: 'main-scenes', pattern: 'src/main/scenes', mode: 'folder' },
        { type: 'main-ipc', pattern: 'src/main/ipc.ts', mode: 'full' },
        { type: 'main-other', pattern: 'src/main/*', mode: 'folder' },
        { type: 'shared', pattern: 'src/shared', mode: 'folder' },
        { type: 'client', pattern: 'src/client', mode: 'folder' },
        { type: 'preload', pattern: 'src/preload', mode: 'folder' },
        { type: 'bootstrap', pattern: 'src/bootstrap', mode: 'folder' },
        { type: 'presentation', pattern: 'src/presentation', mode: 'folder' },
        { type: 'modules-contracts', pattern: 'src/modules/*/dto', mode: 'folder' },
        { type: 'modules-contracts', pattern: 'src/modules/*/vo', mode: 'folder' },
        { type: 'modules-contracts', pattern: 'src/modules/*/*/dto', mode: 'folder' },
        { type: 'modules-contracts', pattern: 'src/modules/*/*/vo', mode: 'folder' },
        { type: 'module-adapters', pattern: 'src/modules/*/adapters', mode: 'folder' },
        {
          type: 'module-connections-contracts',
          pattern: 'src/modules/settings/connections/models/ConnectionSettings.ts',
          mode: 'full'
        },
        {
          type: 'module-connections-contracts',
          pattern: 'src/modules/settings/connections/ports/ModelConnectionGateway.ts',
          mode: 'full'
        },
        {
          type: 'module-connections-contracts',
          pattern: 'src/modules/settings/connections/ports/ConnectionSettingsGateway.ts',
          mode: 'full'
        },
        {
          type: 'module-connections-contracts',
          pattern:
            'src/modules/settings/connections/services/ConnectionSettingsApplicationService.ts',
          mode: 'full'
        },
        {
          type: 'module-connections-contracts',
          pattern: 'src/modules/settings/connections/services/resolveConnectionSettings.ts',
          mode: 'full'
        },
        {
          type: 'module-connections-contracts',
          pattern: 'src/modules/settings/connections/services/impl/ManageConnectionSettings.ts',
          mode: 'full'
        },
        { type: 'module', pattern: 'src/modules', mode: 'folder' },
        { type: 'domain', pattern: 'src/domain', mode: 'folder' },
        { type: 'infrastructure', pattern: 'src/infrastructure', mode: 'folder' },
        {
          type: 'common-operation-id',
          pattern: 'src/common/contracts/OperationId.ts',
          mode: 'full'
        },
        { type: 'common-errors', pattern: 'src/common/errors', mode: 'folder' },
        { type: 'common', pattern: 'src/common', mode: 'folder' }
      ]
    },
    rules: {
      'boundaries/element-types': [
        'error',
        {
          default: 'disallow',
          rules: [
            {
              from: 'main-entry',
              allow: ['main-assembly', 'main-ipc']
            },
            {
              from: 'main-assembly',
              allow: [
                'main-assembly',
                'main-appearance',
                'main-appearance-private',
                'main-system-path',
                'main-app-update',
                'main-connections',
                'main-projects',
                'main-projects-contracts',
                'main-projects-workspace-files',
                'main-scenes',
                'main-scenes-contracts',
                'main-project-files',
                'main-project-files-contracts',
                'main-project-files-storage',
                'main-scene-canvas',
                'main-scene-canvas-contracts',
                'main-scene-generation',
                'main-scene-generation-contracts',
                'main-webgal',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'main-scene-preview',
                'main-scene-preview-contracts',
                'main-scene-preview-facts',
                'main-scene-export',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'main-ai',
                'main-git',
                'main-ipc',
                'main-other',
                'infrastructure',
                'module',
                'module-connections-contracts',
                'module-adapters',
                'modules-contracts',
                'domain',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'bootstrap-renderer',
              allow: [
                'presentation',
                'main-ipc',
                'client',
                'common',
                'common-errors',
                'common-operation-id',
                'dev-browser',
                'shared'
              ]
            },
            {
              from: 'dev-server',
              allow: [
                'dev-server',
                'main-assembly',
                'main-ipc',
                'client',
                'domain',
                'infrastructure',
                'module',
                'module-connections-contracts',
                'module-adapters',
                'modules-contracts',
                'common',
                'common-errors',
                'common-operation-id',
                'main-appearance',
                'main-appearance-private',
                'main-scene-generation',
                'main-scene-generation-contracts',
                'main-system-path',
                'main-app-update',
                'main-connections',
                'main-projects',
                'main-projects-contracts',
                'main-scenes',
                'main-scenes-contracts',
                'main-project-files',
                'main-project-files-contracts',
                'main-scene-canvas',
                'main-webgal-runtime',
                'main-scene-preview',
                'main-scene-preview-contracts',
                'main-scene-preview-facts',
                'main-scene-export',
                'main-webgal-preview',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'main-other',
                'shared'
              ]
            },
            {
              from: 'dev-browser',
              allow: [
                'dev-browser',
                'dev-fixtures',
                'client',
                'main-ipc',
                'modules-contracts',
                'common',
                'common-errors',
                'common-operation-id',
                'shared'
              ]
            },
            {
              from: 'dev-fixtures',
              allow: [
                'dev-fixtures',
                'client',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'modules-contracts',
                'main-appearance',
                'main-appearance-private',
                'shared',
                'main-other'
              ]
            },
            {
              from: 'bootstrap',
              allow: ['client']
            },
            {
              from: 'presentation',
              allow: ['client', 'shared', 'common', 'common-errors']
            },
            {
              from: 'client',
              allow: [
                'client',
                'shared',
                'modules-contracts',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'preload',
              allow: ['preload', 'client', 'shared', 'modules-contracts', 'common', 'common-errors']
            },
            {
              from: 'shared',
              allow: ['shared']
            },
            {
              from: 'main-appearance-private',
              allow: [
                'main-appearance',
                'main-appearance-private',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-appearance',
              allow: [
                'main-appearance',
                'main-appearance-private',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-system-path',
              allow: [
                'shared',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-app-update',
              allow: [
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-connections',
              allow: [
                'module-connections-contracts',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-ai',
                'main-other'
              ]
            },
            {
              from: 'main-projects',
              allow: [
                'main-projects-contracts',
                'main-projects-workspace-files',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'domain'
              ]
            },
            {
              from: 'main-projects-contracts',
              allow: [
                'main-projects-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-projects-workspace-files',
              allow: [
                'main-projects',
                'infrastructure',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-scenes',
              allow: [
                'main-scenes',
                'main-scenes-contracts',
                'main-projects-contracts',
                'main-webgal-contracts',
                'shared',
                'infrastructure',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-project-files'
              ]
            },
            {
              from: 'main-scenes-contracts',
              allow: [
                'main-scenes-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-project-files',
              allow: [
                'main-project-files-storage',
                'main-project-files-contracts',
                'main-projects-contracts',
                'main-scenes',
                'main-scene-canvas-contracts',
                'main-webgal-contracts',
                'module',
                'modules-contracts',
                'project-versioning-entry',
                'main-project-versioning-contracts',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-project-files-storage',
              allow: [
                'main-project-files-storage',
                'shared',
                'infrastructure',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-project-files-contracts',
              allow: [
                'main-project-files-contracts',
                'main-projects-contracts',
                'main-scene-canvas-contracts',
                'module',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-scene-canvas',
              allow: [
                'main-scene-canvas',
                'main-scene-canvas-contracts',
                'main-project-files-storage',
                'main-project-files-contracts',
                'main-git',
                'module',
                'modules-contracts',
                'project-versioning-entry',
                'main-project-versioning-contracts',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-project-files'
              ]
            },
            {
              from: 'main-scene-canvas-contracts',
              allow: [
                'main-scene-canvas-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-webgal-contracts',
              allow: [
                'main-webgal-contracts',
                'main-scenes-contracts',
                'infrastructure',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-project-files'
              ]
            },
            {
              from: 'main-webgal-runtime',
              allow: [
                'main-webgal-runtime',
                'main-webgal-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-webgal-preview',
              allow: [
                'main-webgal-preview',
                'main-webgal-runtime',
                'main-webgal-contracts',
                'main-scenes-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-webgal',
              allow: [
                'main-webgal',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-git',
              allow: [
                'main-git',
                'infrastructure',
                'domain',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-project-versioning-contracts',
              allow: [
                'main-project-versioning-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-project-versioning',
              allow: [
                'main-project-versioning',
                'main-project-versioning-contracts',
                'main-git',
                'infrastructure',
                'main-ipc',
                'shared',
                'domain',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-projects'
              ]
            },
            {
              from: 'project-versioning-entry',
              allow: [
                'main-project-versioning',
                'main-project-versioning-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-ai',
              allow: [
                'main-ai',
                'main-git',
                'infrastructure',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-connections',
                'module-connections-contracts'
              ]
            },
            {
              from: 'main-scene-generation-contracts',
              allow: [
                'main-scene-generation-contracts',
                'modules-contracts',
                'main-scenes-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'main-scene-generation',
              allow: [
                'main-scene-generation',
                'main-scene-generation-contracts',
                'main-ai',
                'main-git',
                'main-scenes',
                'main-scenes-contracts',
                'main-project-files-contracts',
                'main-project-files-storage',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'main-projects-contracts',
                'main-projects-workspace-files',
                'main-scene-canvas',
                'main-scene-canvas-contracts',
                'main-webgal',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'main-scene-preview',
                'main-scene-preview-contracts',
                'modules-contracts',
                'shared',
                'infrastructure',
                'main-ipc',
                'domain',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'main-scene-generation',
              allow: ['module', 'modules-contracts', 'main-other'],
              importKind: 'type'
            },
            {
              from: 'main-other',
              allow: [
                'main-appearance',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'infrastructure'
              ]
            },
            {
              from: 'main-scene-preview-contracts',
              allow: [
                'main-scene-preview-contracts',
                'main-scenes',
                'main-scenes-contracts',
                'main-projects-workspace-files',
                'main-webgal-contracts',
                'shared',
                'infrastructure',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-project-files'
              ]
            },
            {
              from: 'main-scene-preview-facts',
              allow: [
                'main-scene-preview-facts',
                'main-scene-preview',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'shared',
                'infrastructure',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-projects'
              ]
            },
            {
              from: 'main-scene-preview-facts',
              allow: ['module', 'main-other', 'main-projects'],
              importKind: 'type'
            },
            {
              from: 'main-scene-preview-facts',
              allow: ['modules-contracts', 'main-other', 'main-projects'],
              importKind: 'type'
            },
            {
              from: 'main-scene-preview',
              allow: [
                'main-scene-preview',
                'main-scene-preview-contracts',
                'main-scene-preview-facts',
                'main-scene-generation-contracts',
                'main-scene-generation',
                'main-scenes',
                'main-scenes-contracts',
                'main-projects-workspace-files',
                'main-webgal',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'shared',
                'infrastructure',
                'main-ipc',
                'domain',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-projects',
                'main-project-files'
              ]
            },
            {
              from: 'main-scene-preview',
              allow: ['module', 'main-other', 'main-projects', 'main-project-files'],
              importKind: 'type'
            },
            {
              from: 'main-scene-preview',
              allow: ['modules-contracts', 'main-other', 'main-projects', 'main-project-files'],
              importKind: 'type'
            },
            {
              from: 'main-scene-export',
              allow: [
                'main-scene-export',
                'main-scene-preview-contracts',
                'main-scene-preview-facts',
                'main-scenes-contracts',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-git',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'shared',
                'infrastructure',
                'main-ipc',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-projects'
              ]
            },
            {
              from: 'main-scene-export',
              allow: ['module', 'main-other', 'main-projects'],
              importKind: 'type'
            },
            {
              from: 'main-ipc',
              allow: [
                'main-ipc',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other'
              ]
            },
            {
              from: 'domain',
              allow: ['common-errors', 'common-operation-id']
            },
            {
              from: 'infrastructure',
              allow: [
                'domain',
                'module',
                'module-connections-contracts',
                'main-projects-contracts',
                'main-scenes-contracts',
                'main-scenes',
                'main-project-files-storage',
                'main-project-files-contracts',
                'main-scene-canvas-contracts',
                'main-scene-canvas',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'main-git',
                'main-ai',
                'main-scene-generation',
                'main-scene-generation-contracts',
                'main-project-versioning',
                'main-project-versioning-contracts',
                'project-versioning-entry',
                'shared',
                'common',
                'common-errors',
                'common-operation-id',
                'main-other',
                'main-projects',
                'main-project-files'
              ]
            },
            {
              from: 'module-connections-contracts',
              allow: [
                'module-connections-contracts',
                'module',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'module',
              allow: [
                'main-scenes-contracts',
                'main-project-files-contracts',
                'main-scene-canvas-contracts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: 'module-adapters',
              allow: [
                'module',
                'infrastructure',
                'main-scenes-contracts',
                'main-scenes',
                'main-project-files-contracts',
                'main-projects-workspace-files',
                'main-webgal-contracts',
                'main-webgal-runtime',
                'main-webgal-preview',
                'main-scene-preview-contracts',
                'main-scene-preview-facts',
                'shared',
                'common',
                'common-errors',
                'common-operation-id'
              ]
            },
            {
              from: [
                'main-entry',
                'presentation',
                'main-ipc',
                'client',
                'preload',
                'infrastructure',
                'module',
                'module-adapters'
              ],
              allow: ['modules-contracts'],
              importKind: 'type'
            },
            {
              from: [
                'main-entry',
                'infrastructure',
                'main-projects',
                'main-project-files',
                'main-scene-canvas',
                'main-scene-export',
                'main-scene-preview'
              ],
              allow: ['main-project-versioning-contracts'],
              importKind: 'type'
            },
            {
              from: 'modules-contracts',
              allow: ['modules-contracts', 'shared'],
              importKind: 'type'
            },
            {
              from: 'common',
              allow: ['common']
            },
            {
              from: 'common-errors',
              allow: ['common-errors']
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'boundaries/external': [
        'error',
        { default: 'disallow', rules: [{ from: 'shared', allow: ['zod'] }] }
      ]
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/presentation/**'],
    rules: {
      'max-lines': [
        'error',
        {
          max: backendLineBudget.max,
          skipBlankLines: false,
          skipComments: false
        }
      ]
    }
  },
  ...backendLineBudget.legacyOversized.map((entry) => ({
    files: [entry.path],
    rules: {
      'max-lines': [
        'error',
        {
          max: entry.max,
          skipBlankLines: false,
          skipComments: false
        }
      ]
    }
  })),
  eslintConfigPrettier
)
