# Insight Group portfolio

The portfolio is implemented in [insight_group..html](./insight_group..html).
Its services are Graphic Design, Motion Graphics, AI Video Creation, Animation
and Website Design, with Graphic Design as the primary focus.

## Adding portfolio projects

Edit the `P` array in `insight_group..html`. Each project requires a title,
category, short description and image path. The image path is relative to the
HTML file; put image files alongside the HTML or in a folder such as `images/`,
then enter a path such as `images/event-poster.jpg`. Use an empty string when a
project does not have an image yet.

For example:

```js
{
  title: 'Project title',
  category: 'Graphic Design',
  description: 'A short description of the completed work.',
  image: 'images/project-image.jpg',
  url: 'https://example.com/project', // optional
  role: 'Designer', // optional
  creatorName: '', // optional; leave blank if unknown
}
```

Use one of the existing category names. Projects with an image display the full
image in project details. The gallery initially shows six projects and offers
See More/Show Less when the selected category contains additional projects. If
a category has no projects, its filter shows an empty-gallery message.

Set `creatorName` when the person responsible is known. The project details
show that name separately as Designer, Developer, Creator or Animator based on
the project's category; blank names are not displayed.
