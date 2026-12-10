// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Graphics (CG) | Course Outcome: CO6
// File    : CO6_Textures_Lighting.cpp
// Purpose : Procedural 2D mipmapped textures, GL_LIGHT0 lighting & shading
// =============================================================================

#if defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl.h>
#include <OpenGL/glu.h>
#include <GLUT/glut.h>
#else
#include <GL/freeglut.h>
#include <GL/gl.h>
#include <GL/glu.h>
#endif
#include <algorithm>
#include <cmath>
#include <cstdlib>

static GLuint texFloor = 0;
static GLuint texCrate = 0;
static float angle = 25.0f;

static void generateProceduralTexture(GLuint &texId, bool isCrate) {
    const int width = 64, height = 64;
    GLubyte image[height][width][3];
    for (int i = 0; i < height; ++i) {
        for (int j = 0; j < width; ++j) {
            if (isCrate) {
                bool border = (i < 3 || i >= height - 3 || j < 3 || j >= width - 3 || (i % 16 < 2));
                bool cross = (std::abs(i - j) < 2 || std::abs(i - (width - j)) < 2);
                if (border || cross) {
                    image[i][j][0] = 110; image[i][j][1] = 68; image[i][j][2] = 34;
                } else {
                    int grain = (i * 3 + j * 7) % 20;
                    image[i][j][0] = (GLubyte)(180 + grain);
                    image[i][j][1] = (GLubyte)(130 + grain);
                    image[i][j][2] = (GLubyte)(80 + grain);
                }
            } else {
                bool joint = (i % 16 == 0 || j % 16 == 0);
                if (joint) {
                    image[i][j][0] = 45; image[i][j][1] = 52; image[i][j][2] = 62;
                } else {
                    int noise = (i * 13 + j * 17) % 24;
                    image[i][j][0] = (GLubyte)(140 + noise);
                    image[i][j][1] = (GLubyte)(145 + noise);
                    image[i][j][2] = (GLubyte)(155 + noise);
                }
            }
        }
    }
    glGenTextures(1, &texId);
    glBindTexture(GL_TEXTURE_2D, texId);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    gluBuild2DMipmaps(GL_TEXTURE_2D, GL_RGB, width, height, GL_RGB, GL_UNSIGNED_BYTE, image);
    glBindTexture(GL_TEXTURE_2D, 0);
}

static void drawTexturedCrate(float s) {
    float h = s * 0.5f;
    glEnable(GL_TEXTURE_2D);
    glBindTexture(GL_TEXTURE_2D, texCrate);
    glBegin(GL_QUADS);
    glNormal3f(0, 0, 1);  glTexCoord2f(0, 0); glVertex3f(-h, -h,  h); glTexCoord2f(1, 0); glVertex3f( h, -h,  h); glTexCoord2f(1, 1); glVertex3f( h,  h,  h); glTexCoord2f(0, 1); glVertex3f(-h,  h,  h);
    glNormal3f(0, 0, -1); glTexCoord2f(1, 0); glVertex3f(-h, -h, -h); glTexCoord2f(1, 1); glVertex3f(-h,  h, -h); glTexCoord2f(0, 1); glVertex3f( h,  h, -h); glTexCoord2f(0, 0); glVertex3f( h, -h, -h);
    glNormal3f(0, 1, 0);  glTexCoord2f(0, 1); glVertex3f(-h,  h, -h); glTexCoord2f(0, 0); glVertex3f(-h,  h,  h); glTexCoord2f(1, 0); glVertex3f( h,  h,  h); glTexCoord2f(1, 1); glVertex3f( h,  h, -h);
    glNormal3f(0, -1, 0); glTexCoord2f(1, 1); glVertex3f(-h, -h, -h); glTexCoord2f(0, 1); glVertex3f( h, -h, -h); glTexCoord2f(0, 0); glVertex3f( h, -h,  h); glTexCoord2f(1, 0); glVertex3f(-h, -h,  h);
    glNormal3f(1, 0, 0);  glTexCoord2f(1, 0); glVertex3f( h, -h, -h); glTexCoord2f(1, 1); glVertex3f( h,  h, -h); glTexCoord2f(0, 1); glVertex3f( h,  h,  h); glTexCoord2f(0, 0); glVertex3f( h, -h,  h);
    glNormal3f(-1, 0, 0); glTexCoord2f(0, 0); glVertex3f(-h, -h, -h); glTexCoord2f(1, 0); glVertex3f(-h, -h,  h); glTexCoord2f(1, 1); glVertex3f(-h,  h,  h); glTexCoord2f(0, 1); glVertex3f(-h,  h, -h);
    glEnd();
    glDisable(GL_TEXTURE_2D);
}

static void display() {
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    int w = glutGet(GLUT_WINDOW_WIDTH), h = std::max(1, glutGet(GLUT_WINDOW_HEIGHT));

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluPerspective(45.0, (double)w / h, 1.0, 50.0);

    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();
    glTranslatef(0.0f, -0.6f, -6.5f);
    glRotatef(20.0f, 1.0f, 0.0f, 0.0f);
    glRotatef(angle, 0.0f, 1.0f, 0.0f);

    glEnable(GL_LIGHTING);
    glEnable(GL_LIGHT0);
    glEnable(GL_COLOR_MATERIAL);
    GLfloat pos[] = {-4.0f, 6.0f, 5.0f, 1.0f};
    GLfloat amb[] = {0.28f, 0.30f, 0.36f, 1.0f};
    GLfloat dif[] = {0.90f, 0.92f, 0.98f, 1.0f};
    glLightfv(GL_LIGHT0, GL_POSITION, pos);
    glLightfv(GL_LIGHT0, GL_AMBIENT, amb);
    glLightfv(GL_LIGHT0, GL_DIFFUSE, dif);

    // Textured concrete floor
    glEnable(GL_TEXTURE_2D);
    glBindTexture(GL_TEXTURE_2D, texFloor);
    glColor3f(0.85f, 0.88f, 0.92f);
    glNormal3f(0.0f, 1.0f, 0.0f);
    glBegin(GL_QUADS);
    glTexCoord2f(0, 0); glVertex3f(-4, -0.6f, -4);
    glTexCoord2f(4, 0); glVertex3f( 4, -0.6f, -4);
    glTexCoord2f(4, 4); glVertex3f( 4, -0.6f,  4);
    glTexCoord2f(0, 4); glVertex3f(-4, -0.6f,  4);
    glEnd();
    glDisable(GL_TEXTURE_2D);

    // Textured lit crate
    glColor3f(1.0f, 0.95f, 0.85f);
    glPushMatrix();
    glTranslatef(0.0f, 0.0f, 0.0f);
    drawTexturedCrate(1.2f);
    glPopMatrix();

    glDisable(GL_LIGHTING);
    glutSwapBuffers();
}

static void keyboard(unsigned char key, int, int) {
    if (key == 'q' || key == 'Q') angle -= 6.0f;
    else if (key == 'e' || key == 'E') angle += 6.0f;
    else if (key == 27) std::exit(0);
    glutPostRedisplay();
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB | GLUT_DEPTH);
    glutInitWindowSize(960, 640);
    glutCreateWindow("ColdFlow CG CO6 - Procedural Textures & Lighting");
    glClearColor(0.035f, 0.055f, 0.085f, 1.0f);
    glEnable(GL_DEPTH_TEST);
    glEnable(GL_NORMALIZE);
    generateProceduralTexture(texFloor, false);
    generateProceduralTexture(texCrate, true);
    glutDisplayFunc(display);
    glutKeyboardFunc(keyboard);
    glutMainLoop();
    return 0;
}
