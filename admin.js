(() => {
  'use strict';

  const CATEGORIES = [
    'Graphic Design',
    'Website Design',
    'Motion Graphics',
    'Animation',
    'AI Video Creation',
  ];
  const SIZES = ['', 'w', 't', 'sq'];
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const BUCKET = 'project-images';

  const config = window.SUPABASE_CONFIG || {};
  const loginView = document.querySelector('#login-view');
  const dashboardView = document.querySelector('#dashboard-view');
  const loginForm = document.querySelector('#login-form');
  const loginStatus = document.querySelector('#login-status');
  const projectList = document.querySelector('#project-list');
  const loadingState = document.querySelector('#loading-state');
  const emptyState = document.querySelector('#empty-state');
  const globalStatus = document.querySelector('#global-status');
  const projectDialog = document.querySelector('#project-dialog');
  const projectForm = document.querySelector('#project-form');
  const formStatus = document.querySelector('#form-status');
  const imageInput = document.querySelector('#image-file');
  const imageDropArea = document.querySelector('#image-drop-area');
  const imagePreview = document.querySelector('#image-preview');
  const optimizationStatus = document.querySelector('#optimization-status');
  const deleteDialog = document.querySelector('#delete-dialog');
  const deleteMessage = document.querySelector('#delete-message');

  let supabase;
  let projects = [];
  let editingProject = null;
  let pendingDelete = null;
  let previewUrl = null;
  let pendingImageFile = null;
  let originalImageSize = 0;
  let optimizationVersion = 0;

  const OPTIMIZED_MAX_DIMENSION = 2000;
  const OPTIMIZED_QUALITY = 0.9;

  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setOptimizationStatus(message = '', show = false) {
    optimizationStatus.textContent = message;
    optimizationStatus.hidden = !show;
  }

  function setStatus(element, message, type = '') {
    element.textContent = message;
    element.className = `status${type ? ` ${type}` : ''}`;
  }

  function isConfigured() {
    return (
      config.url &&
      !config.url.includes('YOUR_SUPABASE') &&
      config.publishableKey &&
      !config.publishableKey.includes('YOUR_SUPABASE')
    );
  }

  function initializeClient() {
    if (!window.supabase?.createClient) {
      setStatus(loginStatus, 'Supabase SDK could not be loaded.', 'error');
      loginView.hidden = false;
      return false;
    }

    if (!isConfigured()) {
      setStatus(
        loginStatus,
        'Supabase configuration is missing. Add the project URL and publishable key.',
        'error',
      );
      loginView.hidden = false;
      return false;
    }

    supabase = window.supabase.createClient(config.url, config.publishableKey);
    return true;
  }

  function isAdmin(user) {
    return user?.app_metadata?.role === 'admin';
  }

  function showLogin(message = '') {
    dashboardView.hidden = true;
    loginView.hidden = false;
    setStatus(loginStatus, message, message ? 'error' : '');
  }

  function showDashboard(user) {
    loginView.hidden = true;
    dashboardView.hidden = false;
    document.querySelector('#admin-user').textContent = user.email || '';
  }

  function resetPreview() {
    optimizationVersion += 1;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    pendingImageFile = null;
    originalImageSize = 0;
    imagePreview.replaceChildren();
    const label = document.createElement('span');
    label.textContent = 'No image selected';
    imagePreview.append(label);
    setOptimizationStatus();
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size === 0) {
            reject(new Error('Image optimization produced an empty file.'));
            return;
          }
          resolve(blob);
        },
        type,
        quality,
      );
    });
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('The selected image could not be read.'));
      image.src = source;
    });
  }

  async function optimizeImage(file) {
    if (file.type === 'image/gif') {
      return {
        file,
        type: file.type,
        extension: 'gif',
        optimized: false,
      };
    }

    const sourceUrl = URL.createObjectURL(file);
    try {
      const image = await loadImage(sourceUrl);
      const scale = Math.min(
        1,
        OPTIMIZED_MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight),
      );
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser cannot optimize images.');

      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);

      let blob = await canvasToBlob(
        canvas,
        'image/webp',
        OPTIMIZED_QUALITY,
      );
      if (blob.type !== 'image/webp' || blob.size === 0) {
        throw new Error('WebP optimization is not supported.');
      }

      if (blob.size >= file.size) {
        return {
          file,
          type: file.type,
          extension: file.name.split('.').pop()?.toLowerCase() || 'jpg',
          optimized: false,
          keptOriginal: true,
        };
      }

      return {
        file: new File([blob], file.name, { type: 'image/webp' }),
        type: 'image/webp',
        extension: 'webp',
        optimized: true,
      };
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  async function selectImage(file) {
    if (!file) {
      resetPreview();
      return;
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setStatus(formStatus, 'Choose a JPEG, PNG, WebP or GIF image.', 'error');
      imageInput.value = '';
      pendingImageFile = null;
      resetPreview();
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setStatus(formStatus, 'The selected image exceeds 10 MB.', 'error');
      imageInput.value = '';
      pendingImageFile = null;
      resetPreview();
      return;
    }

    const version = ++optimizationVersion;
    originalImageSize = file.size;
    pendingImageFile = file;
    setOptimizationStatus('Optimizing image…', true);
    setStatus(formStatus, '');

    let optimized;
    try {
      optimized = await optimizeImage(file);
    } catch (error) {
      optimized = {
        file,
        type: file.type,
        extension: file.name.split('.').pop()?.toLowerCase() || 'jpg',
        optimized: false,
      };
      setStatus(
        formStatus,
        'Optimization failed; the original image will be used.',
        'error',
      );
    }

    if (version !== optimizationVersion) return;
    if (!optimized.file || optimized.file.size === 0) {
      pendingImageFile = file;
      setStatus(formStatus, 'Image optimization failed. Please choose another file.', 'error');
      resetPreview();
      return;
    }
    if (optimized.file.size > MAX_IMAGE_BYTES) {
      pendingImageFile = file;
      setStatus(formStatus, 'The optimized image exceeds 10 MB.', 'error');
      resetPreview();
      return;
    }

    pendingImageFile = optimized.file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(optimized.file);
    showPreview(previewUrl);

    const saved = Math.max(0, originalImageSize - optimized.file.size);
    const percentage = originalImageSize
      ? Math.round((saved / originalImageSize) * 100)
      : 0;
    setOptimizationStatus(
      optimized.optimized
        ? `Optimization complete · ${formatFileSize(originalImageSize)} → ${formatFileSize(optimized.file.size)} · ${percentage}% saved`
        : optimized.type === 'image/gif'
          ? `GIF kept unchanged · ${formatFileSize(originalImageSize)} · animation preserved`
          : `Optimization complete · original kept · ${formatFileSize(originalImageSize)} · optimized output was not smaller`,
      true,
    );
  }

  function showPreview(source) {
    imagePreview.replaceChildren();
    const img = document.createElement('img');
    img.alt = 'Selected project image preview';
    img.src = source;
    imagePreview.append(img);
  }

  function getImageUrl(path) {
    if (!path) return '';
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return data?.publicUrl || '';
  }

  function validateUrl(value) {
    if (value == null || value === '') return true;
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        Boolean(url.hostname) &&
        /^https?:\/\/[^/?#\s]+/i.test(value)
      );
    } catch {
      return false;
    }
  }

  function validateProject(values) {
    if (!values.title.trim()) return 'Enter a project title.';
    if (values.title.length > 160) return 'Project title is too long.';
    if (!CATEGORIES.includes(values.category)) return 'Choose a valid category.';
    if (!values.description.trim()) return 'Enter a project description.';
    if (values.description.length > 2000) return 'Project description is too long.';
    if (values.project_url && !validateUrl(values.project_url))
      return 'Project URL must be a valid HTTP or HTTPS URL.';
    if (values.project_url && values.project_url.length > 2048)
      return 'Project URL is too long.';
    if (values.role.length > 120) return 'Role is too long.';
    if (values.creator_name.length > 160) return 'Creator name is too long.';
    if (values.image_alt.length > 240) return 'Image alt text is too long.';
    if (!SIZES.includes(values.size)) return 'Choose a valid card size.';
    if (
      values.display_order !== null &&
      (!Number.isInteger(values.display_order) ||
        values.display_order < 1 ||
        values.display_order > 999999)
    ) {
      return 'Display order must be a whole number from 1 to 999999.';
    }
    return '';
  }

  function projectFromForm() {
    const data = new FormData(projectForm);
    const projectUrl = String(data.get('project_url') || '').trim();
    const displayOrderValue = String(data.get('display_order') || '').trim();
    return {
      title: String(data.get('title') || '').trim(),
      category: String(data.get('category') || ''),
      description: String(data.get('description') || '').trim(),
      image_path: String(data.get('image_path') || '').trim(),
      image_alt: String(data.get('image_alt') || '').trim(),
      project_url: projectUrl || null,
      role: String(data.get('role') || '').trim(),
      creator_name: String(data.get('creator_name') || '').trim(),
      size: String(data.get('size') || ''),
      display_order: displayOrderValue ? Number(displayOrderValue) : null,
      published: data.get('published') === 'on',
    };
  }

  function setFormValues(project) {
    projectForm.elements.title.value = project.title || '';
    projectForm.elements.category.value = project.category || '';
    projectForm.elements.description.value = project.description || '';
    projectForm.elements.image_path.value = project.image_path || '';
    projectForm.elements.image_alt.value = project.image_alt || '';
    projectForm.elements.project_url.value = project.project_url || '';
    projectForm.elements.role.value = project.role || '';
    projectForm.elements.creator_name.value = project.creator_name || '';
    projectForm.elements.size.value = project.size || '';
    projectForm.elements.display_order.value = project.display_order ?? '';
    projectForm.elements.published.checked = Boolean(project.published);
  }

  function openProjectDialog(project = null) {
    editingProject = project;
    projectForm.reset();
    resetPreview();
    setFormValues(project || {});
    document.querySelector('#form-title').textContent = project
      ? 'Edit project'
      : 'Add project';
    setStatus(formStatus, '');
    if (project?.image_path) showPreview(getImageUrl(project.image_path));
    projectDialog.showModal();
  }

  function closeProjectDialog() {
    projectDialog.close();
    editingProject = null;
    pendingImageFile = null;
    resetPreview();
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function createButton(text, className, handler) {
    const button = createElement('button', `btn ${className}`, text);
    button.type = 'button';
    button.addEventListener('click', handler);
    return button;
  }

  function renderProjects() {
    const query = document.querySelector('#project-search').value.trim().toLowerCase();
    const visible = projects.filter((project) =>
      `${project.title} ${project.category}`.toLowerCase().includes(query),
    );

    projectList.replaceChildren();
    emptyState.hidden = visible.length > 0;
    loadingState.hidden = true;

    visible.forEach((project) => {
      const card = createElement('article', 'project-card');
      const image = getImageUrl(project.image_path);
      let thumbnail;
      if (image) {
        thumbnail = createElement('img', 'project-thumbnail');
        thumbnail.src = image;
        thumbnail.alt = project.image_alt || project.title || '';
      } else {
        thumbnail = createElement('div', 'project-thumbnail empty', 'No image');
      }

      const details = createElement('div');
      details.append(
        createElement('h3', '', project.title || 'Untitled project'),
        createElement('div', 'project-card-meta', ''),
      );
      const meta = details.lastElementChild;
      meta.append(
        createElement('span', '', project.category || 'Uncategorized'),
        createElement(
          'span',
          `badge${project.published ? ' published' : ''}`,
          project.published ? 'Published' : 'Draft',
        ),
      );

      const actions = createElement('div', 'project-card-actions');
      actions.append(
        createButton('Edit', 'secondary', () => openProjectDialog(project)),
        createButton(
          project.published ? 'Unpublish' : 'Publish',
          'secondary',
          () => togglePublished(project),
        ),
        createButton('Delete', 'danger', () => openDeleteDialog(project)),
      );

      card.append(thumbnail, details, actions);
      projectList.append(card);
    });

    document.querySelector('#total-count').textContent = String(projects.length);
    document.querySelector('#published-count').textContent = String(
      projects.filter((project) => project.published).length,
    );
    document.querySelector('#draft-count').textContent = String(
      projects.filter((project) => !project.published).length,
    );
  }

  async function loadProjects() {
    loadingState.hidden = false;
    emptyState.hidden = true;
    projectList.replaceChildren();
    setStatus(globalStatus, '');

    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true });

    loadingState.hidden = true;
    if (error) {
      setStatus(globalStatus, `Could not load projects: ${error.message}`, 'error');
      emptyState.hidden = false;
      emptyState.textContent = 'Projects could not be loaded.';
      return;
    }

    projects = Array.isArray(data) ? data : [];
    renderProjects();
  }

  function safeFileName(name) {
    const base = name
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return base || 'project-image';
  }

  function makeImagePath(file) {
    const extension =
      file.type === 'image/webp'
        ? 'webp'
        : file.type === 'image/gif'
          ? 'gif'
          : file.type === 'image/png'
            ? 'png'
            : file.type === 'image/jpeg'
              ? 'jpg'
              : file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const token =
      window.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const baseName = safeFileName(file.name).replace(/\.[^.]+$/, '');
    return `projects/${token}-${baseName}.${extension}`;
  }

  async function uploadPendingImage() {
    if (!pendingImageFile) return projectForm.elements.image_path.value;

    if (!ALLOWED_TYPES.includes(pendingImageFile.type)) {
      throw new Error('Choose a JPEG, PNG, WebP or GIF image.');
    }
    if (pendingImageFile.size > MAX_IMAGE_BYTES) {
      throw new Error('The selected image exceeds 10 MB.');
    }

    const path = makeImagePath(pendingImageFile);
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, pendingImageFile, {
        contentType: pendingImageFile.type,
        upsert: false,
      });

    if (error) throw error;
    return path;
  }

  async function deleteOldImage(path) {
    if (!path) return;
    const { error } = await supabase.storage.from(BUCKET).remove([path]);
    if (error) throw error;
  }

  async function saveProject(event) {
    event.preventDefault();
    setStatus(formStatus, '');
    const values = projectFromForm();
    const validationError = validateProject(values);
    if (validationError) {
      setStatus(formStatus, validationError, 'error');
      return;
    }

    const saveButton = document.querySelector('#save-project');
    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';

    const previousImagePath = editingProject?.image_path || '';
    let uploadedPath = '';

    try {
      uploadedPath = await uploadPendingImage();
      values.image_path = uploadedPath;

      let result;
      if (editingProject) {
        result = await supabase.rpc('admin_update_project', {
          p_id: editingProject.id,
          p_title: values.title,
          p_category: values.category,
          p_description: values.description,
          p_image_path: values.image_path || null,
          p_image_alt: values.image_alt || null,
          p_project_url: values.project_url,
          p_role: values.role || null,
          p_creator_name: values.creator_name || null,
          p_size: values.size || null,
          p_display_order: values.display_order,
          p_published: values.published,
        });
      } else {
        result = await supabase.rpc('admin_create_project', {
          p_title: values.title,
          p_category: values.category,
          p_description: values.description,
          p_image_path: values.image_path || null,
          p_image_alt: values.image_alt || null,
          p_project_url: values.project_url,
          p_role: values.role || null,
          p_creator_name: values.creator_name || null,
          p_size: values.size || null,
          p_display_order: values.display_order,
          p_published: values.published,
        });
      }

      if (result.error) throw result.error;

      if (
        uploadedPath &&
        previousImagePath &&
        previousImagePath !== uploadedPath
      ) {
        try {
          await deleteOldImage(previousImagePath);
        } catch (cleanupError) {
          console.warn('Project saved, but old image cleanup failed:', cleanupError);
        }
      }

      closeProjectDialog();
      setStatus(globalStatus, 'Project saved.', 'success');
      await loadProjects();
    } catch (error) {
      if (uploadedPath) {
        try {
          await supabase.storage.from(BUCKET).remove([uploadedPath]);
        } catch (cleanupError) {
          console.warn('Could not clean up failed upload:', cleanupError);
        }
      }
      setStatus(formStatus, error.message || 'Could not save the project.', 'error');
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save project';
    }
  }

  async function togglePublished(project) {
    setStatus(globalStatus, '');
    const { error } = await supabase
      .from('projects')
      .update({ published: !project.published })
      .eq('id', project.id);

    if (error) {
      setStatus(globalStatus, `Could not update publication: ${error.message}`, 'error');
      return;
    }
    await loadProjects();
  }

  function openDeleteDialog(project) {
    pendingDelete = project;
    deleteMessage.textContent =
      `Delete “${project.title || 'Untitled project'}”? This cannot be undone.`;
    deleteDialog.showModal();
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const button = document.querySelector('#confirm-delete');
    button.disabled = true;
    setStatus(globalStatus, '');

    try {
      const { error } = await supabase.rpc('admin_delete_project', {
        p_id: pendingDelete.id,
      });
      if (error) throw error;

      if (pendingDelete.image_path) {
        try {
          await deleteOldImage(pendingDelete.image_path);
        } catch (cleanupError) {
          console.warn('Project deleted, but image cleanup failed:', cleanupError);
        }
      }

      deleteDialog.close();
      pendingDelete = null;
      setStatus(globalStatus, 'Project deleted.', 'success');
      await loadProjects();
    } catch (error) {
      setStatus(globalStatus, `Could not delete project: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      showLogin(`Could not sign out: ${error.message}`);
      return;
    }
    showLogin();
  }

  async function handleSession(session) {
    if (!session?.user) {
      showLogin();
      return;
    }
    if (!isAdmin(session.user)) {
      await supabase.auth.signOut();
      showLogin('Your account does not have administrator access.');
      return;
    }
    showDashboard(session.user);
    await loadProjects();
  }


  document.querySelector('#sign-out').addEventListener('click', signOut);
  document.querySelector('#add-project').addEventListener('click', () =>
    openProjectDialog(),
  );
  document.querySelector('#project-search').addEventListener('input', renderProjects);
  document.querySelector('#close-project-dialog').addEventListener('click', closeProjectDialog);
  document.querySelector('#cancel-project').addEventListener('click', closeProjectDialog);
  document.querySelector('#cancel-delete').addEventListener('click', () => {
    pendingDelete = null;
    deleteDialog.close();
  });
  document.querySelector('#confirm-delete').addEventListener('click', confirmDelete);
  projectForm.addEventListener('submit', saveProject);
  imageInput.addEventListener('change', () => {
    selectImage(imageInput.files?.[0]);
  });

  imageDropArea.addEventListener('click', () => imageInput.click());
  imageDropArea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      imageInput.click();
    }
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    imageDropArea.addEventListener(eventName, (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      imageDropArea.classList.add('drag-over');
    });
  });

  ['dragleave', 'dragend'].forEach((eventName) => {
    imageDropArea.addEventListener(eventName, (event) => {
      event.preventDefault();
      event.stopPropagation();
      imageDropArea.classList.remove('drag-over');
    });
  });

  imageDropArea.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    imageDropArea.classList.remove('drag-over');
    const file = event.dataTransfer?.files?.[0];
    if (!file) {
      setStatus(formStatus, 'Drop an image file into the upload area.', 'error');
      return;
    }
    selectImage(file);
  });

  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => event.preventDefault());

  projectDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeProjectDialog();
  });
  deleteDialog.addEventListener('cancel', () => {
    pendingDelete = null;
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setStatus(loginStatus, '');
    const submitButton = loginForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    submitButton.textContent = 'Signing in…';

    try {
      const email = document.querySelector('#login-email').value.trim();
      const password = document.querySelector('#login-password').value;
      if (!email || !password) {
        setStatus(loginStatus, 'Enter your email and password.', 'error');
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      await handleSession(data.session);
    } catch (error) {
      showLogin(error.message || 'Could not sign in.');
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = 'Sign in';
    }
  });

  async function start() {
    loginView.hidden = false;
    if (!initializeClient()) return;

    const { data, error } = await supabase.auth.getSession();
    if (error) {
      showLogin(`Could not restore your session: ${error.message}`);
      return;
    }
    await handleSession(data.session);

    supabase.auth.onAuthStateChange(async (_event, session) => {
      await handleSession(session);
    });
  }

  start();
})();
